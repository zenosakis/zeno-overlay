'use strict';

const HID = require('node-hid');
const session = require('../hid/session');
const { exchange, pad } = require('../hid/exchange');

const LOGITECH = 0x046d;
// LIGHTSPEED and Unifying receivers that share the same pairing registers.
const RECEIVERS = new Set([0xc52b, 0xc532, 0xc539, 0xc53a, 0xc53f, 0xc541, 0xc545, 0xc547, 0xc54d]);
const SHORT_REPORT = 0x10;
const LONG_REPORT = 0x11;
const RECEIVER_INDEX = 0xff;
const GET_LONG_REGISTER = 0x83;
const PAIRING_REGISTER = 0xb5;
let softwareId = 0;
const routeCache = new Map();
const lastLevels = new Map();

function receiverChannels(devices = HID.devices()) {
  const receivers = new Map();
  for (const device of devices) {
    if (device.vendorId !== LOGITECH || !RECEIVERS.has(device.productId) || !device.path ||
        device.usagePage !== 0xff00 || ![1, 2].includes(device.usage)) continue;
    // Collections of one receiver differ only in the Col number and the trailing index.
    const key = device.path.toLowerCase().replace(/&col\d+/, '').replace(/&[0-9a-f]{4}#\{/, '#{');
    const channels = receivers.get(key) || {};
    channels[device.usage === 1 ? 'short' : 'long'] = { path: device.path };
    receivers.set(key, channels);
  }
  return [...receivers.values()].filter((channels) => channels.short && channels.long);
}

function deviceKind(code, name) {
  if (/headset|\bG(PRO X 2|435|5[35]3|733|933|935)\b/i.test(name)) return 'headset';
  return { 1: 'keyboard', 2: 'mouse', 3: 'keyboard', 8: 'mouse', 9: 'mouse', 11: 'gamepad', 12: 'gamepad' }[code] || 'device';
}

function pairingRequest(subAddress) {
  return [SHORT_REPORT, RECEIVER_INDEX, GET_LONG_REGISTER, PAIRING_REGISTER, subAddress, 0, 0];
}

function pairingReply(frame, subAddress) {
  if (frame.length < 6 || frame[1] !== RECEIVER_INDEX) return null;
  if (frame[0] === SHORT_REPORT && frame[2] === 0x8f &&
      frame[3] === GET_LONG_REGISTER && frame[4] === PAIRING_REGISTER) {
    throw new Error(`receiver register error ${frame[5]}`);
  }
  if (frame[0] !== LONG_REPORT || frame[2] !== GET_LONG_REGISTER ||
      frame[3] !== PAIRING_REGISTER || frame[4] !== subAddress) return null;
  return frame.slice(4);
}

async function askReceiver(channels, subAddress) {
  const shortDevice = await session.acquire(channels.short.path);
  const longDevice = await session.acquire(channels.long.path);
  await session.drain(channels.short.path, shortDevice);
  await session.drain(channels.long.path, longDevice);
  await session.write(channels.short.path, shortDevice, pairingRequest(subAddress));

  const deadline = Date.now() + 500;
  while (Date.now() < deadline) {
    for (const [channel, device] of [[channels.short, shortDevice], [channels.long, longDevice]]) {
      const frame = await session.read(channel.path, device, 50);
      if (!frame.length) continue;
      const answer = pairingReply(frame, subAddress);
      if (answer) return answer;
    }
  }
  throw new Error('receiver timed out');
}

function parsePairing(params) {
  const wirelessProductId = (params[3] << 8) | params[4];
  if (!wirelessProductId) return null;
  return { wirelessProductId, kind: params[7] };
}

function parseName(params) {
  const length = params[1];
  if (!length || params.length < length + 2) return null;
  return String.fromCharCode(...params.slice(2, length + 2));
}

async function listPairedDevices(channels) {
  const found = [];
  for (let slot = 1; slot <= 6; slot += 1) {
    let pairing;
    try {
      pairing = parsePairing(await askReceiver(channels, 0x20 + slot - 1));
    } catch (_) {
      continue;
    }
    if (!pairing) continue;
    let name = pairing.kind === 2 ? 'Logitech 무선 마우스' : 'Logitech 무선 장치';
    try {
      name = parseName(await askReceiver(channels, 0x40 + slot - 1)) || name;
    } catch (_) {}
    found.push({ slot, name, ...pairing });
  }
  return found;
}

function hidppRequest(slot, index, callId, params = []) {
  return pad([LONG_REPORT, slot, index, callId, ...params], 20);
}

function hidppReply(frame, slot, index, call) {
  if (frame.length < 7 || frame[1] !== slot) return null;
  if (frame[2] === 0xff || frame[2] === 0x8f) {
    if (frame[3] !== index || frame[4] !== call) return null;
    if (frame[2] === 0x8f && [0x04, 0x08, 0x09].includes(frame[5])) throw new Error('절전 상태');
    throw new Error(`장치가 배터리 요청을 거부했습니다 (${frame[5]}).`);
  }
  if (frame[2] !== index || frame[3] !== call) return null;
  return frame.slice(4);
}

function call(channel, slot, index, fn, params) {
  softwareId = softwareId % 15 + 1;
  const callId = (fn << 4) | softwareId;
  return exchange(channel, hidppRequest(slot, index, callId, params),
    (frame) => hidppReply(frame, slot, index, callId), 500);
}

async function featureIndex(channel, slot, feature) {
  const params = await call(channel, slot, 0, 0, [feature >> 8, feature & 0xff]);
  return params[0];
}

function parseUnified(params) {
  const fallback = [[8, 100], [4, 50], [2, 20], [1, 5]].find(([flag]) => params[1] & flag);
  const full = params[2] === 3;
  const level = full ? 100 : (params[0] || fallback?.[1] || 0);
  return { level, charging: [1, 2, 3].includes(params[2]) };
}

function parseStatus(params) {
  const full = params[2] === 3;
  return { level: full ? 100 : params[0], charging: [1, 2, 3, 4].includes(params[2]) };
}

function levelFromVoltage(millivolts) {
  const curve = [[4190, 100], [4060, 90], [3980, 80], [3920, 70], [3870, 60], [3830, 50],
    [3790, 40], [3760, 30], [3730, 20], [3690, 10], [3500, 0]];
  if (millivolts >= curve[0][0]) return 100;
  for (let index = 1; index < curve.length; index += 1) {
    const [voltage, percent] = curve[index];
    if (millivolts >= voltage) {
      const [highVoltage, highPercent] = curve[index - 1];
      return Math.round(percent + ((millivolts - voltage) * (highPercent - percent)) / (highVoltage - voltage));
    }
  }
  return 0;
}

function parseVoltage(params) {
  const millivolts = (params[0] << 8) | params[1];
  const charging = Boolean(params[2] & 0x80) && (params[2] & 0x07) < 2;
  return { level: charging && (params[2] & 0x07) === 1 ? 100 : levelFromVoltage(millivolts), charging };
}

const BATTERY_FEATURES = [
  { id: 0x1004, fn: 1, parse: parseUnified },
  { id: 0x1000, fn: 0, parse: parseStatus },
  { id: 0x1001, fn: 0, parse: parseVoltage }
];

async function findBatteryRoute(channel, mouse, lookup = featureIndex) {
  const unifiedOnly = /G502\s*X\s*(LS|LIGHTSPEED)\b/i.test(mouse.name);
  for (const feature of BATTERY_FEATURES) {
    if (unifiedOnly && feature.id !== 0x1004) continue;
    const index = await lookup(channel, mouse.slot, feature.id);
    if (index) return { index, ...feature };
  }
  throw new Error('지원되는 Logitech 배터리 기능을 찾지 못했습니다.');
}

async function verifiedReading(read, previous) {
  const first = await read();
  if (!Number.isInteger(first.level) || first.level < 1 || first.level > 100) {
    throw new Error('배터리 응답을 확인할 수 없습니다.');
  }
  if (first.level <= 20 || Math.abs(first.level - previous) >= 10) {
    const next = await read();
    if (next.level !== first.level) throw new Error('배터리 재확인 중');
    return next;
  }
  return first;
}

async function readDevice(channels, paired) {
  const key = `${channels.long.path}|${paired.slot}|${paired.wirelessProductId}`;
  const base = {
    id: `logitech-${paired.wirelessProductId.toString(16)}-${paired.slot}`,
    kind: deviceKind(paired.kind, paired.name),
    name: paired.name
  };
  try {
    let route = routeCache.get(key);
    if (!route) {
      route = await findBatteryRoute(channels.long, paired);
      routeCache.set(key, route);
    }
    const read = async () => route.parse(await call(channels.long, paired.slot, route.index, route.fn));
    const reading = await verifiedReading(read, lastLevels.get(key));
    lastLevels.set(key, reading.level);
    return { ...base, ...reading, online: true, updatedAt: new Date().toISOString() };
  } catch (error) {
    routeCache.delete(key);
    const asleep = /^timeout/.test(error.message);
    return { ...base, level: null, online: false, asleep, status: asleep ? '응답 없음' : error.message };
  }
}

async function readLogitech() {
  const found = [];
  for (const channels of receiverChannels()) {
    found.push(...await session.serialize(channels.long.path, async () => {
      const devices = [];
      for (const paired of await listPairedDevices(channels)) devices.push(await readDevice(channels, paired));
      return devices;
    }));
  }
  return found;
}

module.exports = {
  findBatteryRoute,
  verifiedReading,
  readLogitech,
  receiverChannels,
  deviceKind,
  pairingRequest,
  pairingReply,
  parsePairing,
  parseName,
  parseUnified,
  parseStatus,
  parseVoltage
};


'use strict';

// 2.4 GHz receivers of wireless mice, keyboards and PlayStation pads.
// Drivers only send battery queries, never settings, and only to receivers they know.
const HID = require('node-hid');
const session = require('../hid/session');
const { exchange, pad } = require('../hid/exchange');
const models = require('./wireless-models');

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const key = (device) => ((device.vendorId << 16) | device.productId) >>> 0;
const within = (value, low, high) => value >= low && value <= high;
const slug = (name) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const reading = (level, charging, name) => ({ level, charging: Boolean(charging), ...(name && { name }) });
// Some receivers echo the empty report id in front of the reply.
const unprefix = (frame, first) => (frame[0] === 0 && frame[1] === first ? frame.slice(1) : frame);

async function ask(device, request, parse, timeoutMs = 600, attempts = 2) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await exchange(device, request, parse, timeoutMs);
    } catch (error) {
      if (attempt >= attempts || !/^timeout/.test(error.message)) throw error;
    }
  }
}

async function withHandle(device, use) {
  const handle = await HID.HIDAsync.open(device.path);
  try {
    return await use(handle);
  } finally {
    await handle.close().catch(() => {});
  }
}

async function feature(handle, id, length) {
  const frame = Array.from(await handle.getFeatureReport(id, length + 1));
  return id === 0 ? frame.slice(1) : frame;
}

function compxRequest(command) {
  const packet = pad([0x08, command], 16);
  return [...packet, (0x55 - packet.reduce((sum, byte) => sum + byte, 0)) & 0xff];
}

function parseCompx(frame) {
  const packet = frame[0] === 0x08 && frame.length >= 17 ? frame.slice(1) : frame;
  if (packet.length < 16 || packet[0] !== 0x04 || packet[1] !== 0 || packet[5] > 100) return null;
  const checksum = (0x55 - 0x08 - packet.slice(0, 15).reduce((sum, byte) => sum + byte, 0)) & 0xff;
  return packet[15] === checksum ? reading(packet[5], packet[6] === 1) : null;
}

function parseAerox(frame, command) {
  const [echo, value] = unprefix(frame, command);
  const step = value & 0x7f;
  if (echo !== command || !step) return null;
  const level = step <= 21 ? (step - 1) * 5 : step;
  return level <= 100 ? reading(level, value & 0x80) : null;
}

function parseRival(frame) {
  const reply = unprefix(frame, 0xaa);
  if (reply[0] === 0xaa) return reply.length >= 4 && within(reply[1], 1, 100) ? reading(reply[1], reply[3]) : null;
  return reply.length >= 3 && within(reply[0], 1, 100) && reply[2] <= 1 ? reading(reply[0], reply[2]) : null;
}

const hyperx = {
  haste: { request: [0, 0x51], parse: (frame) => {
    const reply = unprefix(frame, 0x51);
    if (reply.length < 6 || reply[0] !== 0x51 || (reply[3] === 0x02 && reply[4] === 0xec)) return null;
    return within(reply[4], 1, 100) ? reading(reply[4], reply[5] === 1) : null;
  } },
  dart: { request: [0, 0x51], parse: (frame) => {
    const reply = unprefix(frame, 0x51);
    return reply.length >= 6 && reply.slice(0, 4).join() === '81,0,0,3' && reply[4] <= 100
      ? reading(reply[4], reply[5] === 1) : null;
  } },
  ngenuity: { request: [0x50, 0x02], parse: (reply) => (reply.length >= 4 && reply[0] === 0x51 &&
    reply[1] === 0x02 && reply[2] <= 100 ? reading(reply[2], reply[3] === 1) : null) }
};

function parseSinowealth(frame, swappable) {
  const reply = unprefix(frame, 0xa1);
  if (reply.length < 8 || reply[0] !== 0xa1 || reply[5] !== 0x83) return null;
  if (reply[7] <= 100 && (!swappable || reply[6] <= 1)) return reading(reply[7], reply[6]);
  return swappable && reply[7] <= 1 && reply[6] <= 100 ? reading(reply[6], reply[7]) : null;
}

function razerRequest(transaction, command) {
  const report = new Array(90).fill(0);
  Object.assign(report, { 1: transaction, 5: 0x02, 6: 0x07, 7: command });
  report[88] = report.slice(2, 88).reduce((crc, byte) => crc ^ byte, 0);
  return report;
}

async function askRazer(handle, transaction, command) {
  await handle.sendFeatureReport([0, ...razerRequest(transaction, command)]);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await wait(50);
    const reply = await feature(handle, 0, 90);
    if (reply[1] !== transaction || reply[6] !== 0x07 || reply[7] !== command || reply[0] === 0x01) continue;
    return reply[0] === 0x02 ? reply[9] : null;
  }
  return null;
}

function parseAsus(frame, steps) {
  const reply = unprefix(frame, 0x12);
  if (reply.length < 10 || reply[0] !== 0x12 || reply[1] !== 0x07) return null;
  // Zero without charging means the mouse sleeps, not that it is empty.
  if ((!reply[4] && !reply[9]) || reply[4] > (steps ? 4 : 100)) return null;
  return reading(reply[4] * (steps ? 25 : 1), reply[9]);
}

function parseAttackShark(frame, productId) {
  if (frame.length < 5 || frame[0] !== 0x03 || ![0x40, 0x41, 0x43].includes(frame[2]) || frame[3] > 3) return null;
  const level = productId === 0xfa60 && frame[1] === 0x10 && frame[4] <= 10 ? frame[4] * 10 : frame[4];
  return within(level, 1, 100) ? reading(level, frame[3] === 3, models.attackShark[frame[1]]) : null;
}

function parsePlayStation(frame, dualSense) {
  const bluetooth = frame[0] === (dualSense ? 0x31 : 0x11);
  if (!bluetooth && (frame[0] !== 0x01 || frame.length < 64)) return null;
  const status = frame[dualSense ? (bluetooth ? 54 : 53) : (bluetooth ? 32 : 30)];
  if (status === undefined) return null;
  const step = status & 0x0f;
  if (dualSense) {
    const state = status >> 4;
    if (state > 2) return null;
    return { ...reading(state === 2 ? 100 : Math.min(step * 10 + 5, 100), state === 1), approximate: true };
  }
  const cable = Boolean(status & 0x10);
  if (cable && step > 11) return null;
  return { ...reading(step < 10 ? step * 10 + 5 : 100, cable && step < 10), approximate: true };
}

const asusUsage = (device) => device.usagePage >= 0xff00;
const usage = (page, id) => (device) => device.usagePage === page && (id === undefined || device.usage === id);
const compxGeneric = new Set([0x3554, 0x373b, 0x3710, 0x391d, 0x379a]);
const keychron = { 0xd048: 'Keychron M5', 0xd028: 'Keychron Ultra-Link', 0xd026: 'Keychron Link-KM' };
const msi = {
  0x1fc6: ['MSI VERSA PRO WIRELESS', 0x00ff, 0x01], 0x9e22: ['MSI VERSA 300 ELITE WIRELESS', 0xff0d, 0xb0],
  0x0d3c: ['MSI Clutch GM31 Wireless', 0xff00, 0x01], 0x0d3b: ['MSI Clutch GM31 Wireless', 0xff00, 0x01]
};
const coolerMaster = { 0x01b7: 'Cooler Master MM712 / MM731', 0x0169: 'Cooler Master MM712', 0x0167: 'Cooler Master MM731' };
const playStation = {
  0x0ce6: ['DualSense', true], 0x0df2: ['DualSense Edge', true],
  0x05c4: ['DualShock 4', false], 0x09cc: ['DualShock 4', false]
};

// match() returns the model name, or true to use the USB product name.
const drivers = [
  {
    match: (device) => usage(0xff02)(device) && (device.usage === 2 || [0xfb43, 0xfb44].includes(device.productId)) &&
      (models.compx[key(device)] || (compxGeneric.has(device.vendorId) && device.productId !== 0xfa09)),
    // Keyboard receivers use the same collection with longer reports.
    accept: (info, device) => Boolean(models.compx[key(device)]) || info.output === 16,
    read: (device) => ask(device, compxRequest(0x04), parseCompx)
  },
  {
    match: (device) => usage(0xffc0)(device) && models.steelseries[key(device)]?.[0],
    read: (device) => {
      const family = models.steelseries[key(device)][1];
      if (family === 'rival') return ask(device, pad([0, 0xaa, 0x01], 65), parseRival);
      const command = family === 'wireless' ? 0xd2 : 0x92;
      return ask(device, pad([0, command], 65), (frame) => parseAerox(frame, command));
    }
  },
  {
    match: (device) => usage(0xff00)(device) && models.hyperx[key(device)]?.[0],
    accept: (info) => info.output > 0,
    read: (device) => {
      const { request, parse } = hyperx[models.hyperx[key(device)][1]];
      return ask(device, pad(request, 65), parse, 800);
    }
  },
  {
    match: (device) => models.sinowealth[key(device)]?.[1].includes(device.usagePage) && models.sinowealth[key(device)][0],
    accept: (info) => info.feature >= 63,
    read: (device) => withHandle(device, async (handle) => {
      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (attempt % 3 === 0) await handle.sendFeatureReport(pad([0, 0, 0, 0x02, 0x02, 0, 0x83], 65));
        await wait(100);
        const result = parseSinowealth(await feature(handle, 0, 64), models.sinowealth[key(device)][2]);
        if (result) return result;
      }
      throw new Error('timeout waiting for battery response');
    })
  },
  {
    match: (device) => device.vendorId === 0x1532 && usage(0x01, 0x02)(device),
    accept: (info) => info.feature >= 89,
    read: (device) => withHandle(device, async (handle) => {
      for (const transaction of [0x1f, 0x3f, 0xff, 0x80]) {
        const level = await askRazer(handle, transaction, 0x80);
        // A sleeping mouse answers zero.
        if (level) return reading(Math.round(level / 2.55), await askRazer(handle, transaction, 0x84) === 1);
      }
      throw new Error('timeout waiting for battery response');
    })
  },
  {
    match: (device) => asusUsage(device) && models.asus[key(device)]?.[0],
    accept: (info) => info.output >= 63,
    read: (device) => ask(device, pad([0, 0x12, 0x07], 65), (frame) => parseAsus(frame, models.asus[key(device)][1]))
  },
  {
    match: (device) => device.vendorId === 0x1d57 && [0xfa60, 0xfa62, 0xfa65, 0xfa55, 0x2126, 0x2155].includes(device.productId) &&
      (device.usagePage === 0x000a || (device.productId === 0xfa65 && usage(0xff00, 0x01)(device))) && 'Attack Shark',
    // The receiver pushes a frame about every two seconds; right after a reconnect the first one can be a false 100%.
    read: (device) => {
      let last;
      return exchangePassive(device, (frame) => {
        const result = parseAttackShark(frame, device.productId);
        if (!result) return null;
        const confirmed = last?.level === result.level;
        last = result;
        return confirmed ? result : null;
      }, 5000);
    }
  },
  {
    kind: 'device',
    match: (device) => device.vendorId === 0x3434 && usage(0xffc1, 0x01)(device) && keychron[device.productId],
    read: (device) => withHandle(device, async (handle) => {
      const request = pad([0xb3, 0x06], 64);
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await handle.sendFeatureReport(request).catch(() => handle.write(request));
        const deadline = Date.now() + 500;
        while (Date.now() < deadline) {
          const reply = await handle.read(100);
          if (reply?.length > 20 && reply[0] === 0xb4 && reply[1] === 0x06 && (reply[20] & 0x7f) <= 100) {
            return reading(reply[20] & 0x7f, reply[20] & 0x80);
          }
        }
      }
      throw new Error('timeout waiting for battery response');
    })
  },
  {
    match: (device) => {
      const model = device.vendorId === 0x0db0 && msi[device.productId];
      return model && usage(model[1], model[2])(device) && model[0];
    },
    read: (device) => (device.productId === 0x1fc6
      ? ask(device, pad([0, 0x0d, 0xb0, 0x01, 0, 0, 0, 0x05], 65), (frame) => {
        const reply = frame.length === 65 ? frame.slice(1) : frame;
        return reply[6] === 0x05 && within(reply[8], 1, 100) && [1, 2].includes(reply[9]) ? reading(reply[8], reply[9] === 1) : null;
      })
      : ask(device, pad([0, 0x0f, 0x20], 65), (frame) => {
        const reply = unprefix(frame, 0x0f);
        return reply[0] === 0x0f && reply[1] === 0x20 && (reply[14] & 0x7f) <= 100 ? reading(reply[14] & 0x7f, reply[14] & 0x80) : null;
      }))
  },
  {
    match: (device) => device.vendorId === 0x2516 && usage(0xff0a)(device) && coolerMaster[device.productId],
    read: (device) => ask(device, pad([0, 0x46, 0x81], 65), (frame) => (frame[0] === 0x47 && frame[1] === 0x81 &&
      within(frame[10], 1, 100) ? reading(frame[10], frame[11]) : null))
  },
  {
    kind: 'gamepad',
    match: (device) => device.vendorId === 0x054c && usage(0x01, 0x05)(device) && playStation[device.productId]?.[0],
    // Over Bluetooth the pad sends the battery only after another app enabled full reports.
    // Enabling them here would break games that use the simple format, so this only listens.
    read: (device) => exchangePassive(device, (frame) => parsePlayStation(frame, playStation[device.productId][1]), 500),
    silent: 'USB로 연결하면 잔량 표시'
  }
];

async function exchangePassive(device, accept, timeoutMs) {
  const handle = await session.acquire(device.path);
  await session.drain(device.path, handle);
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = await session.read(device.path, handle, Math.min(100, Math.max(1, deadline - Date.now())));
    const result = frame.length ? accept(frame) : null;
    if (result) return result;
  }
  throw new Error('timeout waiting for battery response');
}

// Standard HID battery usages: Battery Strength, Relative and Absolute State Of Charge.
const BATTERY_USAGES = [0x00060020, 0x00850064, 0x00850065];

function batteryField(collections) {
  const flat = (list) => list.flatMap((collection) => [collection, ...flat(collection.children || [])]);
  for (const type of ['featureReports', 'inputReports']) {
    for (const report of flat(collections).flatMap((collection) => collection[type] || [])) {
      let bit = 0;
      for (const item of report.items) {
        const index = item.usages?.findIndex((id) => BATTERY_USAGES.includes(id)) ?? -1;
        const offset = bit + Math.max(index, 0) * item.reportSize;
        if (index >= 0 && !item.isConstant && item.reportSize === 8 && offset % 8 === 0 && item.logicalMaximum > item.logicalMinimum) {
          return { type, id: report.reportId, length: report.byteLength, offset: 1 + offset / 8,
            min: item.logicalMinimum, max: item.logicalMaximum };
        }
        bit += item.reportSize * item.reportCount;
      }
    }
  }
  return null;
}

function fieldLevel(field, frame) {
  const raw = frame[field.offset];
  if (raw === undefined || raw < field.min || raw > field.max) return null;
  return Math.round((raw - field.min) * 100 / (field.max - field.min));
}

const described = new Map();

// Opening a device just to read its descriptor is only needed once per connection.
function describe(device) {
  let pending = described.get(device.path);
  if (!pending) {
    const largest = (reports) => Math.max(0, ...reports.map((report) => report.byteLength));
    pending = withHandle(device, async (handle) => {
      const collections = await handle.getCollections();
      return {
        output: largest(collections.flatMap((collection) => collection.outputReports)),
        feature: largest(collections.flatMap((collection) => collection.featureReports)),
        battery: batteryField(collections)
      };
    }).catch(() => ({ output: 0, feature: 0, battery: null }));
    described.set(device.path, pending);
  }
  return pending;
}

const standard = {
  read: (device) => withHandle(device, async (handle) => {
    const { battery } = await describe(device);
    const read = battery.type === 'featureReports' ? 'getFeatureReport' : 'getInputReport';
    const level = fieldLevel(battery, Array.from(await handle[read](battery.id, battery.length + 1)));
    if (level === null) throw new Error('battery report is out of range');
    return reading(level, false);
  })
};

// Vendors with their own reader.
const HANDLED = new Set([0x046d, 0x04b4]);

function inputKind(device) {
  if (device.usagePage !== 0x01) return null;
  return { 2: 'mouse', 4: 'gamepad', 5: 'gamepad', 6: 'keyboard' }[device.usage] || null;
}

async function findTargets(devices, inspect = describe) {
  const present = devices.filter((device) => device.path);
  for (const path of described.keys()) {
    if (!present.some((device) => device.path === path)) described.delete(path);
  }
  const targets = new Map();
  const claimed = new Set();
  for (const device of present) {
    for (const driver of drivers) {
      const model = driver.match(device);
      if (!model) continue;
      claimed.add(key(device));
      if (targets.has(key(device)) || (driver.accept && !driver.accept(await inspect(device), device))) break;
      const name = typeof model === 'string' ? model : device.product || '무선 마우스';
      const kind = driver.kind || (/keyboard|blackwidow|huntsman|deathstalker/i.test(name) ? 'keyboard' : 'mouse');
      // Cable and receiver have different ids, so a known model is identified by its name.
      targets.set(key(device), { device, driver, kind, name, id: typeof model === 'string' ? slug(model) : undefined });
      break;
    }
  }
  for (const device of present) {
    // Windows already reports the battery of Bluetooth devices.
    if (claimed.has(key(device)) || HANDLED.has(device.vendorId) || /hid#\{/i.test(device.path)) continue;
    const kind = present.filter((other) => key(other) === key(device)).map(inputKind).find(Boolean);
    if (!kind || targets.has(key(device)) || !(await inspect(device)).battery) continue;
    targets.set(key(device), { device, driver: standard, kind, name: device.product || '무선 장치' });
  }
  return [...targets.values()];
}

async function readTarget({ device, driver, kind, name, id = key(device).toString(16).padStart(8, '0') }) {
  const base = { id: `hid-${id}`, kind, name, updatedAt: new Date().toISOString() };
  try {
    return { ...base, ...await driver.read(device), online: true };
  } catch (error) {
    const asleep = /^timeout/.test(error.message);
    if (asleep && driver.silent) return { ...base, level: null, online: true, status: driver.silent };
    return { ...base, genericName: true, level: null, online: false, asleep, status: asleep ? '응답 없음' : '읽기 실패' };
  }
}

async function readWireless(devices = HID.devices()) {
  const found = await Promise.all((await findTargets(devices)).map(readTarget));
  // The same model can be present twice, by cable and by receiver; keep the one that answers.
  return found.filter((item) => found.find((other) => other.id === item.id && other.online) === item ||
    (!found.some((other) => other.id === item.id && other.online) && found.find((other) => other.id === item.id) === item));
}

module.exports = {
  readWireless, readTarget, findTargets, batteryField, fieldLevel, compxRequest, parseCompx, parseAerox, parseRival, hyperx,
  parseSinowealth, razerRequest, parseAsus, parseAttackShark, parsePlayStation
};

'use strict';

const HID = require('node-hid');
const { exchange, pad } = require('../hid/exchange');
const { readStation } = require('./flydigi-station');

const INFO_COMMAND = 0xec;
const GAMEPAD = 1; // Space Station device category
const BLUETOOTH = 3; // Space Station connection type
const models = {
  19: 'Apex 2', 20: 'Vader 2', 21: 'Vader 2', 22: 'Vader 2 Pro', 23: 'Vader 2', 24: 'Apex 3', 26: 'Apex 3',
  28: 'Vader 3', 29: 'Apex 3', 80: 'Vader 3 Pro', 81: 'Vader 3 Pro', 84: 'Apex 4', 85: 'Vader 4 Pro',
  91: 'Vader 4 Pro', 95: 'Direwolf 3', 105: 'Vader 4 Pro'
};

function parseBattery(raw) {
  if (raw <= 5) return { level: raw * 20, charging: false };
  // The high nibble is the power state: 1 = charging, 2 = charged.
  if (raw === 6 || raw >> 4 === 1) return { level: null, charging: true };
  if (raw >= 0x20 && raw <= 0x25) return { level: (raw & 0x0f) * 20, charging: false };
  // Older pads report a voltage step instead of a 0-5 level.
  if (raw >= 90 && raw <= 130) {
    return { level: Math.round((Math.max(98, Math.min(114, raw)) - 98) / 16 * 100), charging: false };
  }
  return { level: null, charging: false };
}

function parseInfo(frame) {
  if (frame.length < 16 || frame[0] !== 0x04 || frame[15] !== INFO_COMMAND || !frame[3]) return null;
  const model = models[frame[3]];
  return { name: model ? `Flydigi ${model}` : 'Flydigi 컨트롤러', ...parseBattery(frame[11]), approximate: true };
}

// Space Station uses the same steps, but its 0 means that the level is not known yet.
// It asks the pad only when the pad connects, so neither the level nor charging changes until the next connection.
function fromStation({ type, connected, battery }) {
  const model = models[type];
  const { level, charging } = battery >= 1 && battery <= 6 ? parseBattery(battery) : { level: null, charging: false };
  return {
    name: model ? `Flydigi ${model}` : 'Flydigi 컨트롤러', genericName: !model, approximate: true, online: connected,
    level: connected ? level : null, charging: connected && charging,
    status: !connected ? '연결 끊김' : charging ? '연결할 때 충전 중' : level === null ? '잔량 확인 중' : '연결할 때 잰 잔량'
  };
}

async function readFlydigi(devices = HID.devices(), ask = exchange, station = readStation) {
  const base = { id: 'flydigi', kind: 'gamepad', updatedAt: new Date().toISOString() };
  const channel = devices.find((device) => device.vendorId === 0x04b4 && device.productId === 0x2412 &&
    device.usagePage === 0xffa0 && device.path);
  if (channel) {
    try {
      const info = await ask(channel, pad([0x05, INFO_COMMAND], 12), parseInfo, 1000);
      return [{ ...base, ...info, online: true }];
    } catch (_) {
      return [{ ...base, name: 'Flydigi 컨트롤러', genericName: true, level: null, online: false, status: '컨트롤러 응답 없음' }];
    }
  }
  // In XInput mode Windows only sees an emulated wired Xbox 360 pad with a constant "full" battery,
  // so ask the service of Space Station 4 instead.
  if (devices.some((device) => device.vendorId === 0x045e && device.productId === 0x028e && /flydigi/i.test(device.product))) {
    let status = 'Space Station 창을 닫으면 표시';
    try {
      const pads = (await station()).filter((device) => device.category === GAMEPAD && device.connection !== BLUETOOTH);
      const found = pads.find((device) => device.connected) || pads[0];
      if (found) return [{ ...base, ...fromStation(found) }];
      status = 'Space Station에서 패드를 찾지 못함';
    } catch (error) {
      if (error.code === 'ENOENT') status = 'Space Station 4 설치 또는 FN+A 3초';
    }
    return [{ ...base, name: 'Flydigi 컨트롤러', genericName: true, level: null, online: true, status }];
  }
  return [];
}

module.exports = { readFlydigi, parseInfo, parseBattery };

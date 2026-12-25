'use strict';

const HID = require('node-hid');
const { exchange, pad } = require('../hid/exchange');

const INFO_COMMAND = 0xec;
const models = {
  19: 'Apex 2', 20: 'Vader 2', 21: 'Vader 2', 22: 'Vader 2 Pro', 23: 'Vader 2', 24: 'Apex 3', 26: 'Apex 3',
  28: 'Vader 3', 29: 'Apex 3', 80: 'Vader 3 Pro', 81: 'Vader 3 Pro', 84: 'Apex 4', 85: 'Vader 4 Pro',
  91: 'Vader 4 Pro', 95: 'Direwolf 3', 105: 'Vader 4 Pro'
};

function parseBattery(raw) {
  if (raw <= 5) return { level: raw * 20, charging: false };
  if (raw === 6) return { level: null, charging: true };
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

async function readFlydigi(devices = HID.devices(), ask = exchange) {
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
  // In XInput mode Windows only sees an emulated wired Xbox 360 pad with a constant "full" battery.
  if (devices.some((device) => device.vendorId === 0x045e && device.productId === 0x028e && /flydigi/i.test(device.product))) {
    return [{ ...base, name: 'Flydigi 컨트롤러', genericName: true, level: null, online: true,
      status: 'X 모드는 잔량 미제공 · FN+A로 전환' }];
  }
  return [];
}

module.exports = { readFlydigi, parseInfo, parseBattery };

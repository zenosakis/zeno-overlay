'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { parseReportDescriptor } = require('node-hid');
const wireless = require('../src/main/providers/wireless');
const { readHeadsets, parseSupported, parseHeadset } = require('../src/main/providers/headsets');

const levels = (result) => result && [result.level, result.charging];
const hid = (vendorId, productId, usagePage, usage, extra) => ({ vendorId, productId, usagePage, usage,
  path: `\\\\?\\HID#VID_${vendorId.toString(16)}&PID_${productId.toString(16)}#${usagePage}-${usage}`, ...extra });
const inspect = (info) => async () => ({ output: 0, feature: 0, battery: null, ...info });

test('Compx receivers: request checksum and validated reply', () => {
  const request = wireless.compxRequest(0x04);
  assert.deepEqual([request.length, request[0], request[1], request[16]], [17, 0x08, 0x04, 0x49]);
  const packet = [0x04, 0, 0, 0, 0x02, 0x5f, 0x01, 0x10, 0x3b, 0, 0, 0, 0, 0, 0];
  const checksum = (0x55 - 0x08 - packet.reduce((a, b) => a + b)) & 0xff;
  assert.deepEqual(levels(wireless.parseCompx([0x08, ...packet, checksum])), [95, true]);
  assert.equal(wireless.parseCompx([0x08, ...packet, checksum ^ 1]), null);
});

test('SteelSeries, HyperX and Sinowealth replies follow the documented frames', () => {
  assert.deepEqual(levels(wireless.parseAerox([0xd2, 0x04], 0xd2)), [15, false]);
  assert.deepEqual(levels(wireless.parseAerox([0x92, 0x95], 0x92)), [100, true]);
  assert.equal(wireless.parseAerox([0xd2, 0x00], 0xd2), null);
  assert.equal(wireless.parseAerox([0x92, 0x05], 0xd2), null);
  assert.deepEqual(levels(wireless.parseRival([50, 0, 1])), [50, true]);
  assert.deepEqual(levels(wireless.parseRival([0xaa, 70, 0, 0])), [70, false]);
  assert.deepEqual(levels(wireless.hyperx.haste.parse([0x51, 0, 0, 0x09, 0x4e, 0, 0x0a])), [78, false]);
  assert.equal(wireless.hyperx.haste.parse([0x51, 0, 0, 0x02, 0xec, 0xac]), null);
  assert.deepEqual(levels(wireless.hyperx.ngenuity.parse([0x51, 0x02, 85, 1])), [85, true]);
  assert.deepEqual(levels(wireless.parseSinowealth([0xa1, 0, 2, 2, 0, 0x83, 0, 41])), [41, false]);
  assert.deepEqual(levels(wireless.parseSinowealth([0xa1, 0, 2, 2, 0, 0x83, 60, 1], true)), [60, true]);
  assert.equal(wireless.parseSinowealth([0xa4, 0, 2, 2, 0, 0x83, 0, 50]), null);
});

test('Razer, ASUS, Attack Shark and PlayStation frames', () => {
  const report = wireless.razerRequest(0x1f, 0x80);
  assert.deepEqual([report.length, report[1], report[5], report[6], report[7], report[88]], [90, 0x1f, 2, 7, 0x80, 0x85]);
  const asus = Object.assign(new Array(64).fill(0), { 0: 0x12, 1: 0x07, 4: 3 });
  assert.deepEqual([wireless.parseAsus(asus, true).level, wireless.parseAsus(asus, false).level], [75, 3]);
  assert.equal(wireless.parseAsus(Object.assign([...asus], { 4: 0 }), false), null);
  assert.deepEqual(wireless.parseAttackShark([3, 0x06, 0x40, 1, 100], 0xfa60), { level: 100, charging: false, name: 'Attack Shark X8 Plus' });
  assert.equal(wireless.parseAttackShark([3, 0x10, 0x40, 1, 9], 0xfa60).level, 90);
  const usb = (index, status) => Object.assign(new Array(64).fill(0), { 0: 1, [index]: status });
  assert.deepEqual(levels(wireless.parsePlayStation(usb(53, 0x17), true)), [75, true]);
  assert.deepEqual(levels(wireless.parsePlayStation(usb(53, 0x2a), true)), [100, false]);
  assert.deepEqual(levels(wireless.parsePlayStation(usb(30, 0x14), false)), [45, true]);
  assert.equal(wireless.parsePlayStation(new Array(10).fill(1), true), null);
});

test('only known receivers are queried', async () => {
  const found = async (devices, info) => (await wireless.findTargets(devices, inspect(info))).map(({ name, kind }) => [name, kind]);
  assert.deepEqual(await found([hid(0x1038, 0x1838, 0xffc0, 1), hid(0x1038, 0x1838, 1, 2)]), [['SteelSeries Aerox 3 Wireless', 'mouse']]);
  assert.deepEqual(await found([hid(0x1532, 0x00c1, 1, 2, { product: 'Razer Viper V3 Pro' })], { feature: 90 }), [['Razer Viper V3 Pro', 'mouse']]);
  assert.deepEqual(await found([hid(0x1532, 0x00c1, 1, 2)], { feature: 8 }), []);
  assert.deepEqual(await found([hid(0x3554, 0x1234, 0xff02, 2)], { output: 16 }), [['무선 마우스', 'mouse']]);
  assert.deepEqual(await found([hid(0x3554, 0x1234, 0xff02, 2)], { output: 19 }), []);
  assert.deepEqual(await found([hid(0x258a, 0x010c, 0xff00, 1), hid(0x258a, 0x010c, 1, 6), hid(0x0b05, 0x18f3, 0xff72, 0xa1)], { output: 64, feature: 64 }), []);
  assert.deepEqual(await found([hid(0x1234, 0x0001, 1, 6, { product: 'Pad K' })], { battery: {} }), [['Pad K', 'keyboard']]);
  assert.deepEqual(await found([hid(0x1234, 0x0002, 0x84, 4)], { battery: {} }), []);
});

test('a silent receiver counts as asleep and a PlayStation pad explains the missing level', async () => {
  const driver = { read: async () => { throw new Error('timeout waiting'); } };
  const target = { device: hid(0x1038, 0x1838, 0xffc0, 1), kind: 'mouse', name: 'Aerox', id: 'aerox' };
  const asleep = await wireless.readTarget({ ...target, driver });
  assert.deepEqual([asleep.id, asleep.online, asleep.asleep, asleep.level], ['hid-aerox', false, true, null]);
  const pad = await wireless.readTarget({ ...target, driver: { ...driver, silent: 'USB' } });
  assert.deepEqual([pad.online, pad.level, pad.status], [true, null, 'USB']);
});

test('standard HID battery field is located inside a real descriptor', () => {
  // Mouse collection, feature report 5: one padding byte, then Battery Strength 0-200.
  const descriptor = [0x05, 0x01, 0x09, 0x02, 0xa1, 0x01, 0x85, 0x05, 0x15, 0x00, 0x26, 0xc8, 0x00, 0x75, 0x08, 0x95, 0x01,
    0xb1, 0x01, 0x05, 0x06, 0x09, 0x20, 0xb1, 0x02, 0xc0];
  const field = wireless.batteryField(parseReportDescriptor(Buffer.from(descriptor)));
  assert.deepEqual([field.type, field.id, field.offset, field.max], ['featureReports', 5, 2, 200]);
  assert.equal(wireless.fieldLevel(field, [5, 0, 100]), 50);
  assert.equal(wireless.fieldLevel(field, [5, 0, 255]), null);
});

test('headsets are matched by id before HeadsetControl may touch them', async () => {
  const rules = 'ATTRS{idVendor}=="1038", ATTRS{idProduct}=="2202", X\nATTRS{idVendor}=="054c", ATTRS{idProduct}=="0ec2", X';
  assert.deepEqual([...parseSupported(rules)], ['1038:2202', '054c:0ec2']);
  const calls = [];
  const reply = (status, level) => JSON.stringify({ devices: [{ device: 'SteelSeries Arctis Nova 7',
    capabilities: ['CAP_BATTERY_STATUS'], battery: { status, level } }] });
  const [headset, ...others] = await readHeadsets([hid(0x1038, 0x2202, 0xffc0, 1), hid(0x1038, 0x2202, 0x0c, 1), hid(0x054c, 0x0ec2, 1, 1), hid(1, 2, 1, 2)],
    async (args) => { calls.push(args.slice(0, 2)); return args[0] === '-u' ? rules : reply('BATTERY_CHARGING', 60); });
  assert.deepEqual([headset.id, headset.level, headset.charging, headset.online, others.length], ['headset-10382202', 60, true, true, 0]);
  assert.deepEqual(calls, [['-u'], ['-d', '1038:2202']]);
  const off = parseHeadset('1038:2202', reply('BATTERY_UNAVAILABLE', -1));
  assert.deepEqual([off.online, off.level], [false, null]);
  assert.equal(parseHeadset('1038:2202', '{"devices":[]}'), null);
});

const program = path.join(__dirname, '../vendor/headsetcontrol.exe');
test('the bundled HeadsetControl still uses the expected output', { skip: !fs.existsSync(program) }, () => {
  const run = (...args) => execFileSync(program, args, { encoding: 'utf8', windowsHide: true });
  const ids = parseSupported(run('-u'));
  assert.ok(ids.size > 100 && ids.has('1038:2202'));
  const device = parseHeadset('f00b:a00c', JSON.stringify({ devices: JSON.parse(run('--test-device', '-b', '-o', 'json'))
    .devices.filter((item) => item.id_vendor === '0xf00b') }));
  assert.deepEqual([device.online, Number.isInteger(device.level)], [true, true]);
});

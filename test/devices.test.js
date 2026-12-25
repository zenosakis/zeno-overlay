'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const { applyScan, visibleItems } = require('../src/main/devices');
const { scanDevices } = require('../src/main/providers');
const { readFlydigi, parseInfo } = require('../src/main/providers/flydigi');
const { readStation, parseDevices } = require('../src/main/providers/flydigi-station');
const { bluetoothDevices, xinputDevice } = require('../src/main/providers/windows');
const { receiverChannels, deviceKind } = require('../src/main/providers/logitech');

const newDisplay = () => ({ autoAdd: true, hideOffline: false, items: {}, devices: {} });
const mouse = { id: 'mouse', kind: 'mouse', name: 'Mouse', level: 70, online: true };

test('new devices are added once they answer and follow the auto-add choice', () => {
  const items = new Map();
  const display = newDisplay();
  assert.equal(applyScan(items, display, [{ provider: 'a', devices: [{ ...mouse, online: false }] }]), false);
  assert.equal(items.size, 0);
  assert.equal(applyScan(items, display, [{ provider: 'a', devices: [mouse] }]), true);
  assert.equal(applyScan(items, display, [{ provider: 'a', devices: [mouse] }]), false);
  display.autoAdd = false;
  applyScan(items, display, [{ provider: 'b', devices: [{ ...mouse, id: 'pad', kind: 'gamepad' }] }]);
  assert.deepEqual(visibleItems(items, display).map((item) => item.id), ['mouse']);
  display.items.pad = true;
  assert.equal(visibleItems(items, display).length, 2);
});

test('a sleeping device keeps its last level but a disconnected one clears it', () => {
  const items = new Map();
  const display = newDisplay();
  applyScan(items, display, [{ provider: 'a', devices: [mouse] }]);
  const silent = { ...mouse, level: null, online: false };
  applyScan(items, display, [{ provider: 'a', devices: [{ ...silent, asleep: true }] }]);
  assert.deepEqual([items.get('mouse').online, items.get('mouse').level], [false, 70]);
  applyScan(items, display, [{ provider: 'a', devices: [silent] }]);
  assert.equal(items.get('mouse').level, null);
  applyScan(items, display, [{ provider: 'a', devices: [mouse] }]);
  applyScan(items, display, [{ provider: 'a', devices: [] }]);
  assert.deepEqual([items.get('mouse').online, items.get('mouse').level], [false, null]);
  display.hideOffline = true;
  assert.equal(visibleItems(items, display).length, 0);
});

test('hiding the Home Assistant area hides its entities but not devices', () => {
  const items = new Map([['sensor.a', { id: 'sensor.a', source: 'home' }], ['mouse', mouse]]);
  const display = newDisplay();
  assert.equal(visibleItems(items, display).length, 2);
  display.items['home-assistant'] = false;
  assert.deepEqual(visibleItems(items, display).map((item) => item.id), ['mouse']);
});

test('one failing provider does not stop the others', async () => {
  const original = console.error;
  console.error = () => {};
  try {
    const results = await scanDevices({ bad: async () => { throw new Error('x'); }, good: async () => [mouse] });
    assert.deepEqual(results, [{ provider: 'bad', devices: [] }, { provider: 'good', devices: [mouse] }]);
  } finally {
    console.error = original;
  }
});

test('Flydigi D-input info reply identifies Vader 4 Pro and its battery step', async () => {
  const frame = new Array(32).fill(0);
  Object.assign(frame, { 0: 0x04, 3: 91, 11: 4, 15: 0xec });
  assert.equal(parseInfo(frame).name, 'Flydigi Vader 4 Pro');
  assert.equal(parseInfo(frame).level, 80);
  frame[11] = 6;
  assert.deepEqual([parseInfo(frame).level, parseInfo(frame).charging], [null, true]);
  frame[11] = 0x14;
  assert.deepEqual([parseInfo(frame).level, parseInfo(frame).charging], [null, true]);
  frame[11] = 0x25;
  assert.deepEqual([parseInfo(frame).level, parseInfo(frame).charging], [100, false]);
  frame[15] = 0;
  assert.equal(parseInfo(frame), null);
  const dongle = { vendorId: 0x04b4, productId: 0x2412, usagePage: 0xffa0, path: 'x' };
  const [device] = await readFlydigi([dongle], async (_, request) => {
    assert.deepEqual(request, [5, 0xec, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return { name: 'Flydigi Vader 4 Pro', level: 60 };
  });
  assert.deepEqual([device.id, device.level, device.online], ['flydigi', 60, true]);
});

test('Flydigi X-input mode never shows the emulated full battery and keeps the learned name', async () => {
  const pad = { vendorId: 0x045e, productId: 0x028e, product: 'Controller (Flydigi VADER3)' };
  const missing = async () => { throw Object.assign(new Error('x'), { code: 'ENOENT' }); };
  const devices = await readFlydigi([pad], undefined, missing);
  assert.equal(devices[0].level, null);
  assert.deepEqual(await readFlydigi([{ ...pad, product: 'Controller (XBOX 360 For Windows)' }]), []);
  const display = newDisplay();
  display.devices.flydigi = { name: 'Flydigi Vader 4 Pro', kind: 'gamepad', provider: 'flydigi' };
  const items = new Map();
  applyScan(items, display, [{ provider: 'flydigi', devices }]);
  assert.equal(items.get('flydigi').name, 'Flydigi Vader 4 Pro');
});

test('Flydigi X-input mode reads the battery step from Space Station 4', async () => {
  // Shape of a real Vader 4 Pro reply (step 4); firmware entries and the unique id are left out.
  const reply = (connected, battery) => {
    const name = Buffer.from('Controller (Flydigi VADER3)');
    const device = Buffer.concat([Buffer.from([0x0a, name.length]), name,
      Buffer.from([0x10, 1, 0x18, 2, 0x22, 2, 0x66, 0x34, 0x28, 91, 0x40, connected, 0x48, battery, 0x58, 0xde, 0x08, 0x60, 0x8e, 0x05])]);
    return Buffer.concat([Buffer.from([0x08, 0x81, 0x20, 0x10, 1, 0x2a, device.length + 2, 0x0a, device.length]), device]);
  };
  const pad = { vendorId: 0x045e, productId: 0x028e, product: 'Controller (Flydigi VADER3)' };
  const read = async (...state) => (await readFlydigi([pad], undefined, async () => parseDevices(reply(...state))))[0];
  const device = await read(1, 4);
  assert.deepEqual([device.id, device.name, device.level, device.online, device.charging],
    ['flydigi', 'Flydigi Vader 4 Pro', 80, true, false]);
  assert.equal(device.status, '연결할 때 잰 잔량');
  assert.deepEqual([(await read(1, 6)).level, (await read(1, 6)).charging], [null, true]);
  assert.equal((await read(1, 0)).level, null);
  assert.deepEqual([(await read(0, 4)).online, (await read(0, 4)).level], [false, null]);
  assert.equal(parseDevices(Buffer.from([0x08, 1])), null);
  assert.throws(() => parseDevices(reply(1, 4).subarray(0, 20)));

  // A reply may arrive in pieces and after an unrelated message.
  const frame = (message) => {
    const head = Buffer.from('FDG_PROTOCOL\n\0\0\0\0');
    head.writeInt32LE(message.length, 13);
    return Buffer.concat([head, message]);
  };
  const path = `\\\\.\\pipe\\zeno-test-${process.pid}`;
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    socket.once('data', (request) => {
      assert.equal(request.toString('hex'), '4644475f50524f544f434f4c0a050000000881201a00');
      const bytes = Buffer.concat([frame(Buffer.from([0x08, 1])), frame(reply(1, 3))]);
      socket.write(bytes.subarray(0, 40));
      setTimeout(() => socket.write(bytes.subarray(40)), 20);
    });
  });
  await new Promise((resolve) => server.listen(path, resolve));
  try {
    assert.equal((await readStation(path))[0].battery, 3);
  } finally {
    server.close();
  }
  await assert.rejects(readStation(`${path}-none`), { code: 'ENOENT' });
});

test('Bluetooth battery nodes are joined to their device by address', () => {
  const found = bluetoothDevices([
    { id: 'BTHENUM\\DEV_AABBCCDDEEFF\\7&1&0&BLUETOOTHDEVICE_AABBCCDDEEFF', name: 'WH-1000XM5', connected: 255 },
    { id: 'BTHENUM\\{0000111E-0000-1000-8000-00805F9B34FB}_VID&0002054C_PID&0DF0\\7&1&0&AABBCCDDEEFF_C00000000', name: 'WH Hands-Free AG', battery: 80 },
    { id: 'BTHLE\\DEV_112233445566\\8&2&0&112233445566', name: 'MX Master 3', battery: 55, connected: 0 },
    { id: 'BTHENUM\\DEV_001122334455\\7&1', name: 'Phone', connected: 255 }
  ]);
  assert.deepEqual(found.map(({ id, name, kind, level, online }) => [id, name, kind, level, online]), [
    ['bluetooth-AABBCCDDEEFF', 'WH-1000XM5', 'headset', 80, true],
    ['bluetooth-112233445566', 'MX Master 3', 'mouse', 55, false]
  ]);
});

test('XInput reports only real wireless batteries', () => {
  assert.equal(xinputDevice(0, 1, 3), null);
  assert.equal(xinputDevice(0, 0xff, 0), null);
  assert.equal(xinputDevice(1, 3, 2).level, 70);
});

test('Logitech receivers are paired by collection and unknown kinds stay generic', () => {
  const channel = (parent, col, usage) => ({ vendorId: 0x046d, productId: 0xc547, usagePage: 0xff00, usage,
    path: `\\\\?\\HID#VID_046D&PID_C547&MI_02&Col0${col}#${parent}&000${col - 1}#{4d1e55b2}` });
  assert.equal(receiverChannels([channel('a&1&0', 1, 1), channel('b&2&0', 1, 1), channel('b&2&0', 2, 2), channel('a&1&0', 2, 2)]).length, 2);
  assert.equal(receiverChannels([channel('a&1&0', 1, 1)]).length, 0);
  assert.deepEqual([deviceKind(2, 'G502 X LS'), deviceKind(1, 'G915'), deviceKind(99, 'X')], ['mouse', 'keyboard', 'device']);
});

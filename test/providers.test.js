'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { makeRequest, parseReply } = require('../src/main/providers/inzone');
const { parsePairing, parseName, parseUnified, parseStatus } = require('../src/main/providers/logitech');
const { HomeAssistantProvider, normalizeHomeAssistantUrl } = require('../src/main/providers/home-assistant');
const { findBatteryRoute, verifiedReading } = require('../src/main/providers/logitech');

test('G502 X LS uses status, not capabilities, even after a missing feature response', async () => {
  const mouse = { name: 'G502 X LS', slot: 1 };
  const lookup = async (_, slot, feature) => feature === 0x1004 ? 0 : 6;
  await assert.rejects(findBatteryRoute(null, mouse, lookup), /배터리 기능/);
  const route = await findBatteryRoute(null, mouse, async () => 6);
  const frames = [[15, 15, 1, 0], [79, 8, 0, 0]];
  assert.equal(route.parse(frames[route.fn]).level, 79);
});

test('reject a transient 15 percent but accept confirmed low battery', async () => {
  const levels = [15, 79, 15, 15];
  const read = async () => ({ level: levels.shift() });
  await assert.rejects(verifiedReading(read, 79), /재확인/);
  assert.equal((await verifiedReading(read, 79)).level, 15);
});

test('INZONE request has the expected report framing and checksum', () => {
  const request = makeRequest(0x4000);
  assert.equal(request.length, 64);
  assert.deepEqual(request.slice(0, 13), [0x02, 0x0c, 0x01, 0x00, 0xfc, 0x08, 0x96, 0xc3, 0x41, 0x04, 0x01, 0x00, 0x40]);
  assert.equal(request[13], request.slice(6, 13).reduce((sum, value) => sum + value, 0) & 0xff);
});

test('INZONE reply exposes left, right, and case levels', () => {
  const frame = [0x02, 0x12, 0x04, 0xff, 0x0f, 0x00, 0x96, 0xc3, 0x14, 0x04, 0x10, 0x00, 0x40, 0x00, 83, 0x00, 79, 0x00, 92, 0x00];
  frame[19] = frame.slice(5, 19).reduce((sum, value) => sum + value, 0) & 0xff;
  assert.deepEqual(parseReply(frame, 0x4000), { left: 83, right: 79, case: 92 });
});

test('Logitech receiver pairing and name frames are parsed', () => {
  assert.deepEqual(parsePairing([0x20, 0, 0, 0x40, 0x8f, 0, 0, 2]), { wirelessProductId: 0x408f, kind: 2 });
  assert.equal(parseName([0x40, 6, 0x47, 0x35, 0x30, 0x32, 0x20, 0x58]), 'G502 X');
});

test('Logitech battery parsers recognize charging and full states', () => {
  assert.deepEqual(parseUnified([63, 0, 1, 1]), { level: 63, charging: true });
  assert.deepEqual(parseStatus([0, 0, 3]), { level: 100, charging: true });
});

test('Home Assistant compact deltas retain the previous state', () => {
  const updates = [];
  const provider = new HomeAssistantProvider((event) => updates.push(event));
  provider.config = { entities: [{ entityId: 'sensor.room', label: '방 온도', unit: '°C' }] };
  provider.processEntityEvent({ a: { 'sensor.room': { s: '22.4', a: { friendly_name: 'Room' } } } });
  provider.processEntityEvent({ c: { 'sensor.room': { '+': { a: { quality: 'good' } } } } });
  assert.equal(updates.at(-1).item.value, '22.4');
  assert.equal(updates.at(-1).item.name, '방 온도');
});

test('Home Assistant dashboard URLs are normalized to the server origin', () => {
  assert.equal(normalizeHomeAssistantUrl('http://homeassistant.local:8123/lovelace/temp'), 'http://homeassistant.local:8123');
  assert.equal(normalizeHomeAssistantUrl('homeassistant.local:8123'), 'http://homeassistant.local:8123');
});

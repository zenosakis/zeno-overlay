'use strict';

// Wireless headsets through the bundled HeadsetControl program (GPL-3.0, run as a separate process).
const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const HID = require('node-hid');

const INZONE_BUDS = '054c:0ec2'; // read by its own provider, which also knows left, right and case
const candidates = [
  process.resourcesPath && path.join(process.resourcesPath, 'headsetcontrol.exe'),
  path.join(__dirname, '../../../vendor/headsetcontrol.exe')
];
let supported;

function run(args) {
  const program = candidates.find((file) => file && fs.existsSync(file));
  if (!program) return Promise.reject(new Error('headsetcontrol.exe is missing; run "npm run tools"'));
  return new Promise((resolve, reject) => {
    // It exits with 1 when a headset is switched off but still prints the result.
    execFile(program, args, { windowsHide: true, timeout: 8000, maxBuffer: 1 << 20 }, (error, stdout) => {
      if (stdout) resolve(stdout);
      else reject(error || new Error('no output from headsetcontrol'));
    });
  });
}

function parseSupported(rules) {
  return new Set([...rules.matchAll(/idVendor\}=="(\w{4})", ATTRS\{idProduct\}=="(\w{4})"/g)]
    .map(([, vendor, product]) => `${vendor}:${product}`.toLowerCase()));
}

function parseHeadset(id, output) {
  const device = JSON.parse(output).devices?.[0];
  if (!device?.capabilities?.includes('CAP_BATTERY_STATUS')) return null;
  const { status, level } = device.battery || {};
  const online = status === 'BATTERY_AVAILABLE' || status === 'BATTERY_CHARGING';
  return {
    id: `headset-${id.replace(':', '')}`, kind: 'headset', name: device.device,
    level: online && level >= 0 && level <= 100 ? level : null, charging: status === 'BATTERY_CHARGING',
    online, ...(!online && { status: '헤드셋 응답 없음' }), updatedAt: new Date().toISOString()
  };
}

async function readHeadsets(devices = HID.devices(), call = run) {
  // Listing the supported ids does not touch any device.
  supported ||= call(['-u']).then(parseSupported);
  let known;
  try {
    known = await supported;
  } catch (error) {
    supported = undefined;
    throw error;
  }
  const ids = new Set(devices.map((device) => [device.vendorId, device.productId]
    .map((value) => value.toString(16).padStart(4, '0')).join(':')));
  const found = [];
  for (const id of ids) {
    if (id === INZONE_BUDS || !known.has(id)) continue;
    try {
      const headset = parseHeadset(id, await call(['-d', id, '-b', '-o', 'json', '--timeout', '1500']));
      if (headset) found.push(headset);
    } catch (error) {
      console.error(`headset ${id} failed:`, error.message);
    }
  }
  return found;
}

module.exports = { readHeadsets, parseSupported, parseHeadset };

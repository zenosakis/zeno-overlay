'use strict';

const PRESENT_BY_ENUMERATOR = 0x101;
const keys = {
  name: propertyKey('b725f130-47ef-101a-a5f1-02608c9eebac', 10),
  battery: propertyKey('104ea319-6ee2-4701-bd47-8ddbf425bbe5', 2),
  connected: propertyKey('83da6326-97a6-4088-9453-a1923f573b29', 15)
};
let api;

function propertyKey(guid, id) {
  const [a, b, c, d, e] = guid.split('-');
  const key = Buffer.alloc(20);
  key.writeUInt32LE(parseInt(a, 16), 0);
  key.writeUInt16LE(parseInt(b, 16), 4);
  key.writeUInt16LE(parseInt(c, 16), 6);
  Buffer.from(d + e, 'hex').copy(key, 8);
  key.writeUInt32LE(id, 16);
  return key;
}

function load() {
  if (api) return api;
  const koffi = require('koffi');
  const cfg = koffi.load('cfgmgr32.dll');
  const xinput = koffi.load('xinput1_4.dll');
  api = {
    listSize: cfg.func('uint32 __stdcall CM_Get_Device_ID_List_SizeW(_Out_ uint32 *size, str16 filter, uint32 flags)'),
    list: cfg.func('uint32 __stdcall CM_Get_Device_ID_ListW(str16 filter, void *buffer, uint32 size, uint32 flags)'),
    locate: cfg.func('uint32 __stdcall CM_Locate_DevNodeW(_Out_ uint32 *node, str16 id, uint32 flags)'),
    property: cfg.func('uint32 __stdcall CM_Get_DevNode_PropertyW(uint32 node, void *key, _Out_ uint32 *type, void *buffer, _Inout_ uint32 *size, uint32 flags)'),
    xinputBattery: xinput.func('uint32 __stdcall XInputGetBatteryInformation(uint32 slot, uint8 type, void *info)')
  };
  return api;
}

function listNodes(enumerator) {
  const { listSize, list, locate, property } = load();
  const size = [0];
  if (listSize(size, enumerator, PRESENT_BY_ENUMERATOR) || size[0] < 2) return [];
  const buffer = Buffer.alloc(size[0] * 2);
  if (list(enumerator, buffer, size[0], PRESENT_BY_ENUMERATOR)) return [];
  return buffer.toString('utf16le').split('\0').filter(Boolean).map((id) => {
    const node = [0];
    if (locate(node, id, 0)) return { id };
    const read = (key) => {
      const value = Buffer.alloc(1024);
      const length = [value.length];
      return property(node[0], key, [0], value, length, 0) ? null : value.subarray(0, length[0]);
    };
    return {
      id,
      name: read(keys.name)?.toString('utf16le').replace(/\0.*$/, ''),
      battery: read(keys.battery)?.[0],
      connected: read(keys.connected)?.[0]
    };
  });
}

function guessKind(name, handsFree) {
  const kinds = [
    ['gamepad', /controller|gamepad|joy-?con|joystick|dualsense|dualshock|xbox|컨트롤러|게임패드|조이스틱/i],
    ['mouse', /mouse|trackball|\bmx (master|anywhere)|마우스/i],
    ['keyboard', /keyboard|\bkeys\b|키보드/i],
    ['headset', /headset|headphone|buds|airpods|earphone|\bw[hf]-|헤드셋|헤드폰|이어폰|버즈/i]
  ];
  return kinds.find(([, pattern]) => pattern.test(name))?.[0] || (handsFree ? 'headset' : 'device');
}

// The battery can sit on a service node (hands-free profile) while the name and
// connection state sit on the DEV_ node, so nodes are joined by Bluetooth address.
function bluetoothDevices(nodes) {
  const devices = new Map();
  for (const node of nodes) {
    const address = node.id.match(/(?:DEV_|&)([0-9A-F]{12})(?=_|\\|$)/i)?.[1].toUpperCase();
    if (!address) continue;
    const device = devices.get(address) || {};
    devices.set(address, device);
    if (/\\DEV_/i.test(node.id)) {
      device.name = node.name || device.name;
      if (node.connected !== undefined) device.connected = device.connected || Boolean(node.connected);
    } else device.fallback ||= node.name;
    if (Number.isInteger(node.battery) && node.battery <= 100) {
      device.level = node.battery;
      device.handsFree = /0000111E/i.test(node.id);
    }
  }
  return [...devices].filter(([, device]) => device.level !== undefined).map(([address, device]) => {
    const name = device.name || device.fallback || 'Bluetooth 장치';
    return {
      id: `bluetooth-${address}`, name, kind: guessKind(name, device.handsFree),
      level: device.level, online: device.connected !== false, updatedAt: new Date().toISOString()
    };
  });
}

function xinputDevice(slot, type, level) {
  // Only alkaline (2) and NiMH (3) are real readings; wired and emulated pads report type 1.
  if (![2, 3].includes(type) || level > 3) return null;
  return {
    id: `xinput-${slot}`, kind: 'gamepad', name: `Xbox 컨트롤러 ${slot + 1}`,
    level: [5, 35, 70, 100][level], approximate: true, online: true, updatedAt: new Date().toISOString()
  };
}

function readXinput() {
  const found = [];
  for (let slot = 0; slot < 4; slot += 1) {
    const info = Buffer.alloc(2);
    if (load().xinputBattery(slot, 0, info)) continue;
    const device = xinputDevice(slot, info[0], info[1]);
    if (device) found.push(device);
  }
  return found;
}

async function readWindows() {
  if (process.platform !== 'win32') return [];
  return [...bluetoothDevices(['BTHENUM', 'BTHLE', 'BTHLEDEVICE'].flatMap(listNodes)), ...readXinput()];
}

module.exports = { readWindows, listNodes, bluetoothDevices, xinputDevice, guessKind };

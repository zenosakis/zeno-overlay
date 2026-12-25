'use strict';

function isVisible(display, id) {
  return display.items[id] !== false;
}

// Only a sleeping device keeps its last level; a disconnected one would show a stale value.
function offline(id, known, previous, status, asleep = false) {
  return {
    ...known, id, online: false, charging: false, status,
    level: asleep ? previous?.level ?? null : null,
    updatedAt: previous?.updatedAt ?? null
  };
}

// Merges one scan into the live items and remembers new devices in the display settings.
// Returns true when the settings need to be saved.
function applyScan(items, display, results) {
  let changed = false;
  for (const { provider, devices } of results) {
    const seen = new Set();
    for (const { genericName, present, asleep, ...device } of devices) {
      let known = display.devices[device.id];
      // A stale pairing slot is not a connected device, so wait until it answers once.
      if (!known && !device.online && !present) continue;
      if (!known) {
        known = display.devices[device.id] = { name: device.name, kind: device.kind, provider };
        display.items[device.id] ??= display.autoAdd;
        changed = true;
      } else if (!genericName && known.name !== device.name) {
        known.name = device.name;
        changed = true;
      }
      seen.add(device.id);
      items.set(device.id, device.online
        ? { ...device, provider, name: known.name }
        : offline(device.id, known, items.get(device.id), device.status || '연결 끊김', asleep));
    }
    for (const [id, known] of Object.entries(display.devices)) {
      if (known.provider === provider && !seen.has(id)) items.set(id, offline(id, known, items.get(id), '연결 끊김'));
    }
  }
  return changed;
}

function visibleItems(items, display) {
  return [...items.values()].filter((item) => {
    if (!isVisible(display, item.id)) return false;
    if (item.source === 'home') return isVisible(display, 'home-assistant');
    return item.online || !display.hideOffline;
  });
}

module.exports = { isVisible, applyScan, visibleItems };

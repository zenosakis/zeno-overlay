'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const defaults = {
  overlay: {
    locked: false,
    viewMode: 'full',
    opacity: 0.96,
    position: 'bottom-right',
    refreshSeconds: 30
  },
  // items: id -> shown on the overlay, devices: every battery device found so far
  display: { autoAdd: true, hideOffline: false, items: {}, devices: {} },
  homeAssistant: {
    url: '',
    token: '',
    entities: [
      { entityId: 'sensor.living_room_temperature', label: '거실 온도', icon: 'temperature', unit: '°C' }
    ]
  }
};

function configPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function ensureConfig() {
  const file = configPath();
  if (!fs.existsSync(file)) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(defaults, null, 2)}\n`, 'utf8');
  }
  return file;
}

function loadConfig() {
  try {
    const loaded = JSON.parse(fs.readFileSync(ensureConfig(), 'utf8'));
    const merged = {
      ...defaults,
      ...loaded,
      overlay: { ...defaults.overlay, ...loaded.overlay },
      display: { ...structuredClone(defaults.display), ...loaded.display },
      homeAssistant: { ...defaults.homeAssistant, ...loaded.homeAssistant }
    };
    if (!loaded.overlay?.viewMode && loaded.overlay?.compact) merged.overlay.viewMode = 'battery';
    return merged;
  } catch (error) {
    return { ...defaults, configError: error.message };
  }
}

function saveConfig(config) {
  const file = ensureConfig();
  fs.writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, 'utf8');
}

module.exports = { defaults, configPath, ensureConfig, loadConfig, saveConfig };

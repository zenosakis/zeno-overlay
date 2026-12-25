'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { restoreStartup, setRegistration } = require('../src/main/startup');

test('migrate named startup entry, restore missing registration and respect disabled state', () => {
  const executable = 'Zeno Overlay.exe';
  const entry = { name: 'Zeno Overlay', path: executable, scope: 'user', args: [], enabled: true };
  const settings = { openAtLogin: false, launchItems: [entry] };
  const writes = [];
  const app = {
    isPackaged: true,
    getLoginItemSettings: () => settings,
    setLoginItemSettings(options) {
      writes.push(options);
      settings.launchItems = options.openAtLogin ? [entry] : [];
    }
  };
  const config = { overlay: {} };
  const saved = [];
  const restore = () => restoreStartup(app, executable, config, value => saved.push(value.overlay.startup));
  restore();
  assert.deepEqual(saved, [true]);
  settings.launchItems = [];
  restore();
  assert.equal(writes[0].path, executable);
  assert.equal(writes[0].openAtLogin, true);
  entry.enabled = false;
  restore();
  assert.deepEqual(saved, [true, false]);
  assert.equal(writes.length, 1);
  assert.equal(setRegistration(app, executable, false), false);
  restore();
  assert.equal(writes.length, 2);
});

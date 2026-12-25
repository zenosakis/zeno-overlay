'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');

test('changing modes does not toggle the click-through lock', () => {
  const electron = {
    app: { requestSingleInstanceLock: () => false, quit() {} },
    ipcMain: { handle() {}, on() {} }
  };
  const source = fs.readFileSync(require.resolve('../src/main/main'), 'utf8');
  const context = vm.createContext({ require: name => name === 'electron' ? electron : {} });
  vm.runInContext(source + '\nconfig = { overlay: {} };', context);
  for (const locked of [false, true]) {
    context.applyLock(locked);
    for (const mode of ['battery', 'minimal', 'full']) {
      assert.equal(context.applyViewMode(mode, false), mode);
      assert.equal(vm.runInContext('locked', context), locked);
    }
  }
});

test('unlock button restores interaction from locked and hidden states', () => {
  const handlers = {};
  const electron = {
    app: { requestSingleInstanceLock: () => false, quit() {} },
    ipcMain: { handle() {}, on(name, callback) { handlers[name] = callback; } }
  };
  const panel = {
    visible: true, isDestroyed: () => false, webContents: { send() {} },
    getContentBounds: () => ({ x: 100, y: 100, width: 450 }),
    setIgnoreMouseEvents(value) { this.ignore = value; },
    setFocusable(value) { this.focusable = value; },
    hide() { this.visible = false; }, showInactive() { this.visible = true; }
  };
  const button = {
    webContents: { send() {} }, setBounds() {}, setShape() {}, moveTop() {}, isVisible() { return this.visible; },
    hide: panel.hide, showInactive: panel.showInactive
  };
  const source = fs.readFileSync(require.resolve('../src/main/main'), 'utf8');
  const context = vm.createContext({ panel, button, require: name => name === 'electron' ? electron : {} });
  vm.runInContext(source + '\nwindow = panel; unlockWindow = button; unlockReady = true;', context);
  for (const action of ['applyLock(true)', 'setHidden(true)', 'applyLock(true); setHidden(true)']) {
    vm.runInContext(action, context);
    assert.ok(button.visible);
    assert.ok(!panel.visible || panel.ignore);
    handlers['unlock-overlay']({ sender: button.webContents });
    assert.ok(panel.visible && panel.focusable && !panel.ignore && !button.visible);
  }
});

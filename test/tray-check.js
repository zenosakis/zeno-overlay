'use strict';

const { app, nativeImage, Tray } = require('electron');
const assert = require('node:assert/strict');
const { createTrayIcon } = require('../src/main/tray-icon');

app.whenReady().then(() => {
  const icon = createTrayIcon(nativeImage);
  console.log('Tray icon:', icon.getSize(), 'empty:', icon.isEmpty());
  assert.equal(icon.isEmpty(), false);
  assert.ok(icon.toBitmap().some((byte, index) => index % 4 === 3 && byte === 255));
  const tray = new Tray(icon);
  tray.destroy();
  app.exit(0);
}).catch((error) => {
  console.error(error.message);
  app.exit(1);
});

'use strict';
const { app } = require('electron');
const path = require('node:path');
app.whenReady().then(() => {
  const exe = path.join(process.env.LOCALAPPDATA, 'Programs', 'Zeno Overlay', 'Zeno Overlay.exe');
  console.log(require('../src/main/startup').startupEntry(app, exe));
  app.exit(0);
});

'use strict';

const path = require('node:path');
const name = 'Zeno Overlay';

function startupEntry(app, executable) {
  const settings = app.getLoginItemSettings({ path: executable, args: [] });
  return settings.launchItems.find(item =>
    item.name === name && item.scope === 'user' &&
    path.resolve(item.path).toLowerCase() === path.resolve(executable).toLowerCase() &&
    item.args.length === 0);
}

function setRegistration(app, executable, enabled) {
  app.setLoginItemSettings({ name, path: executable, args: [], openAtLogin: enabled, enabled });
  return startupEntry(app, executable)?.enabled === true;
}

function restoreStartup(app, executable, config, save) {
  if (!app.isPackaged || config.configError) return;
  const entry = startupEntry(app, executable);
  if (!entry && config.overlay.startup === true) {
    setRegistration(app, executable, true);
    return;
  }
  const enabled = entry?.enabled === true;
  if (config.overlay.startup !== enabled) {
    config.overlay.startup = enabled;
    save(config);
  }
}

module.exports = { startupEntry, setRegistration, restoreStartup };

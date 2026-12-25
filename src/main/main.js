'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { updateFolder, findUpdate } = require('./updates');
const { startupEntry, setRegistration, restoreStartup } = require('./startup');
const { app, BrowserWindow, globalShortcut, ipcMain, Menu, Tray, nativeImage, screen, shell } = require('electron');
const { scanDevices } = require('./providers');
const { isVisible, applyScan, visibleItems } = require('./devices');
const { HomeAssistantProvider, normalizeHomeAssistantUrl, discoverEntities } = require('./providers/home-assistant');
const { configPath, ensureConfig, loadConfig, saveConfig } = require('./config');

let window;
let unlockWindow;
let unlockReady = false;
let hidden = false;
let settingsWindow;
let tray;
let pollTimer;
let updateTimer;
let checking = false;
let updateStatus = '지금 업데이트 확인';
let config;
let locked = false;
let viewMode = 'full';
let opacity = 0.96;
let scale = 100;
let factor = 1;
let polling = false;
let homeAssistant;
const items = new Map();

const { createTrayIcon } = require('./tray-icon');
const { panelBounds, panelShape, normalizeScale, panelLayout, resizeFromCorner } = require('./placement');
const sizes = { battery: { width: 320, height: 34 }, minimal: { width: 320, height: 58 }, full: { width: 370, height: 460 } };
let dragging = false;
let resizing = null;

function send(channel, payload) {
  if (window && !window.isDestroyed()) window.webContents.send(channel, payload);
}

function homeConfigured() {
  const { url, token, entities } = config.homeAssistant;
  return Boolean(url && token && entities?.length);
}

function overlayItems() {
  return {
    items: visibleItems(items, config.display),
    homeConfigured: homeConfigured(),
    homeVisible: isVisible(config.display, 'home-assistant')
  };
}

function displaySettings() {
  const { autoAdd, hideOffline, devices } = config.display;
  const entry = (id, name, group) => {
    const item = items.get(id);
    return { id, name, group, visible: isVisible(config.display, id), kind: devices[id]?.kind,
      online: item?.online ?? false, level: item?.level ?? null, parts: item?.parts, status: item?.status };
  };
  return {
    autoAdd, hideOffline,
    items: [
      ...Object.entries(devices).map(([id, device]) => entry(id, device.name, 'device')),
      entry('home-assistant', 'Home Assistant 영역', 'home'),
      ...(homeConfigured() ? config.homeAssistant.entities : []).map((entity) => entry(entity.entityId, entity.label || entity.entityId, 'home'))
    ]
  };
}

function publishItems() {
  send('update', { type: 'items', ...overlayItems() });
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('update', { type: 'display', display: displaySettings() });
  }
}

function persist() {
  if (!config.configError) saveConfig(config);
}

function setDisplay(input) {
  for (const option of ['autoAdd', 'hideOffline']) {
    if (typeof input?.[option] === 'boolean') config.display[option] = input[option];
  }
  if (typeof input?.visible === 'boolean' && displaySettings().items.some((item) => item.id === input.id)) {
    config.display.items[input.id] = input.visible;
  }
  persist();
  publishItems();
  rebuildTrayMenu();
  return displaySettings();
}

async function pollDevices() {
  if (polling) return;
  polling = true;
  try {
    if (applyScan(items, config.display, await scanDevices())) {
      persist();
      rebuildTrayMenu();
    }
    publishItems();
  } finally {
    polling = false;
  }
}

function syncUnlockButton() {
  if (!unlockReady || app.isQuitting) return;
  if (!locked && !hidden) {
    unlockWindow.hide();
    return;
  }
  const { x, y, width } = window.getContentBounds();
  const full = viewMode === 'full';
  const size = Math.ceil(26 * factor);
  unlockWindow.setBounds({
    x: x + width - Math.round((full ? 44 : 36) * factor),
    y: y + Math.round((full ? 18 : 4) * factor),
    width: size, height: size
  });
  unlockWindow.setShape([{ x: 0, y: 0, width: size, height: size }]);
  unlockWindow.webContents.send('unlock-scale', factor);
  if (!unlockWindow.isVisible()) unlockWindow.showInactive();
  else unlockWindow.moveTop();
}

function createUnlockButton() {
  unlockWindow = new BrowserWindow({
    width: 26, height: 26, frame: false, transparent: true, show: false,
    focusable: false, skipTaskbar: true, resizable: false, hasShadow: false,
    webPreferences: { preload: path.join(__dirname, 'unlock-preload.js'), sandbox: true, contextIsolation: true }
  });
  unlockWindow.setAlwaysOnTop(true, 'screen-saver');
  unlockWindow.once('ready-to-show', () => {
    unlockReady = true;
    syncUnlockButton();
  });
  unlockWindow.loadFile(path.join(__dirname, '..', 'renderer', 'unlock.html'));
}

function setHidden(value) {
  finishResize();
  hidden = value;
  if (hidden) window.hide();
  else window.showInactive();
  syncUnlockButton();
  rebuildTrayMenu();
}

function unlockOverlay() {
  applyLock(false);
  if (hidden) setHidden(false);
}

function toggleLock() {
  if (hidden || locked) unlockOverlay();
  else applyLock(true);
}

function applyLock(value) {
  finishResize();
  locked = Boolean(value);
  window?.setFocusable(!locked);
  window?.setIgnoreMouseEvents(locked);
  send('update', { type: 'locked', locked });
  syncUnlockButton();
  rebuildTrayMenu();
}

function applyViewMode(value, persist = true) {
  finishResize();
  viewMode = ['battery', 'minimal', 'full'].includes(value) ? value : 'full';
  if (window && !window.isDestroyed()) {
    positionWindow();
  }
  config.overlay.viewMode = viewMode;
  delete config.overlay.compact;
  if (persist) saveConfig(config);
  send('update', { type: 'view-mode', viewMode });
  syncUnlockButton();
  rebuildTrayMenu();
  return viewMode;
}

function applyOpacity(value, persist = true) {
  opacity = Math.max(0.3, Math.min(1, Number(value) || 1));
  window?.setOpacity(opacity);
  config.overlay.opacity = opacity;
  if (persist) saveConfig(config);
  send('update', { type: 'opacity', opacity });
  rebuildTrayMenu();
  return opacity;
}

function applyScale(value) {
  finishResize();
  scale = normalizeScale(value);
  config.overlay.scale = scale;
  if (!config.configError) saveConfig(config);
  positionWindow();
  rebuildTrayMenu();
}

function registerShortcuts() {
  globalShortcut.register('CommandOrControl+Shift+O', toggleLock);
}

function positionWindow() {
  if (!window || window.isDestroyed() || dragging) return;
  const saved = config.overlay.lastPosition;
  const point = Number.isInteger(saved?.x) && Number.isInteger(saved?.y) ? saved : null;
  const area = resizing?.area ?? (point ? screen.getDisplayNearestPoint(point) : screen.getDisplayMatching(window.getBounds())).workArea;
  const layout = panelLayout(area, viewMode, sizes[viewMode], scale);
  factor = layout.factor;
  const bounds = panelBounds(area, layout.width, layout.height, point, config.overlay.position);
  window.setBounds(bounds);
  const { width, height } = window.getContentBounds();
  window.setShape(panelShape(width, Math.min(height, layout.height), layout.radius));
  send('update', { type: 'scale', scale, factor });
  if (!resizing) {
    window.setIgnoreMouseEvents(locked);
    syncUnlockButton();
  }
}

function finishResize() {
  if (!resizing) return;
  const changed = resizing.changed;
  resizing = null;
  if (!changed) return;
  if (!config.configError) saveConfig(config);
  positionWindow();
  rebuildTrayMenu();
}

ipcMain.on('corner-resize', (event, phase, pointer) => {
  if (event.sender !== window?.webContents || locked || hidden || dragging) return;
  if (phase === 'end') return finishResize();
  if (!Number.isFinite(pointer?.x) || !Number.isFinite(pointer?.y)) return;
  if (phase === 'start' && ['nw', 'ne', 'sw', 'se'].includes(pointer.corner)) {
    const bounds = window.getBounds();
    const area = screen.getDisplayMatching(bounds).workArea;
    const layout = panelLayout(area, viewMode, sizes[viewMode], scale);
    resizing = { ...pointer, area, mode: viewMode, size: { ...sizes[viewMode] }, factor,
      bounds: { ...bounds, width: layout.width, height: layout.height }, changed: false };
  } else if (phase === 'move' && resizing) {
    const next = resizeFromCorner(resizing, pointer);
    if (next.scale === scale) return;
    resizing.changed = true;
    scale = next.scale;
    config.overlay.scale = scale;
    config.overlay.lastPosition = { x: next.bounds.x, y: next.bounds.y };
    positionWindow();
  }
});

function createWindow() {
  window = new BrowserWindow({
    width: 390,
    height: 480,
    transparent: true,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    show: false,
    hasShadow: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  window.setAlwaysOnTop(true, 'screen-saver');
  window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  window.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  window.once('ready-to-show', () => {
    scale = normalizeScale(config.overlay.scale);
    applyViewMode(config.overlay.viewMode, false);
    applyLock(viewMode !== 'full' || config.overlay.locked);
    applyOpacity(config.overlay.opacity, false);
    window.showInactive();
    createUnlockButton();
    send('snapshot', snapshot());
  });
  window.on('will-move', () => { if (!resizing) dragging = true; });
  window.on('moved', () => {
    if (!dragging) return;
    dragging = false;
    const { x, y } = window.getBounds();
    config.overlay.lastPosition = { x, y };
    if (!config.configError) saveConfig(config);
    positionWindow();
  });
  screen.on('display-removed', positionWindow);
  screen.on('display-metrics-changed', positionWindow);
  window.on('close', (event) => {
    if (!app.isQuitting) {
      event.preventDefault();
      setHidden(true);
    }
  });
}

function openSettings(tab = 'display') {
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.webContents.send('update', { type: 'tab', tab });
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow({
    width: 760,
    height: 680,
    minWidth: 640,
    minHeight: 520,
    title: 'Zeno Overlay · 설정',
    backgroundColor: '#0b101a',
    autoHideMenuBar: true,
    parent: window,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  settingsWindow.loadFile(path.join(__dirname, '..', 'settings', 'index.html'), { hash: tab });
  settingsWindow.on('closed', () => { settingsWindow = null; });
}

function inferEntityIcon(entity) {
  const hint = `${entity.deviceClass || ''} ${entity.entityId || ''}`.toLowerCase();
  if (hint.includes('temperature')) return 'temperature';
  if (hint.includes('humidity')) return 'humidity';
  if (hint.includes('power') || hint.includes('energy')) return 'power';
  return 'home';
}

function restartHomeAssistant(previousEntities = []) {
  for (const entity of previousEntities) items.delete(entity.entityId);
  publishItems();
  rebuildTrayMenu();
  homeAssistant?.start(config.homeAssistant);
}

function startsAtLogin() {
  return app.isPackaged && startupEntry(app, process.execPath)?.enabled === true;
}

function setStartup(enabled) {
  if (!app.isPackaged || config.configError) return startsAtLogin();
  const startup = setRegistration(app, process.execPath, enabled === true);
  if (startup === enabled) {
    config.overlay.startup = startup;
    saveConfig(config);
  }
  send('update', { type: 'startup', startup, failed: startup !== enabled });
  rebuildTrayMenu();
  return startup;
}

function snapshot() {
  return { ...overlayItems(), locked, viewMode, opacity, scale, factor, startup: startsAtLogin(), canSetStartup: app.isPackaged && !config.configError, configError: config.configError };
}

async function checkUpdate(manual = false) {
  if (!app.isPackaged || checking || app.isQuitting) return;
  const paused = () => !manual && (config.overlay.autoUpdate === false || settingsWindow || dragging || resizing);
  if (paused()) return;
  checking = true;
  rebuildTrayMenu();
  const marker = path.join(app.getPath('userData'), 'update-attempt.txt');
  try {
    const folder = updateFolder();
    if (!manual && fs.existsSync(marker)) {
      const last = fs.readFileSync(marker, 'utf8');
      const latest = JSON.parse(fs.readFileSync(path.join(folder, 'latest.json'), 'utf8'));
      if (last === latest.version && last !== app.getVersion()) {
        updateStatus = '설치 미완료 · 다시 시도';
        return;
      }
    }
    const key = fs.readFileSync(path.join(process.resourcesPath, 'update-public.pem'));
    const stage = path.join(app.getPath('userData'), 'ZenoUpdate.exe');
    const update = await findUpdate(folder, app.getVersion(), key, stage);
    if (!update) {
      updateStatus = '새 버전 없음 · 다시 확인';
      return;
    }
    if (paused() || app.isQuitting) return;
    fs.writeFileSync(marker, update.version);
    const installer = spawn(update.file, ['/S', '--updated', '--force-run'], {
      detached: true, windowsHide: true, stdio: 'ignore'
    });
    await new Promise((resolve, reject) => {
      installer.once('spawn', resolve);
      installer.once('error', reject);
    });
    installer.unref();
    app.quit();
  } catch (error) {
    console.error('Update failed:', error.message);
    updateStatus = '업데이트 실패 · 다시 확인';
  } finally {
    checking = false;
    if (!app.isQuitting) rebuildTrayMenu();
  }
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: hidden ? '오버레이 보이기' : '오버레이 숨기기', click: () => setHidden(!hidden) },
    {
      label: '표시 모드',
      submenu: [
        { label: '완전 최소화 · 배터리', type: 'radio', checked: viewMode === 'battery', click: () => applyViewMode('battery') },
        { label: '최소 정보 · 배터리 + Home Assistant', type: 'radio', checked: viewMode === 'minimal', click: () => applyViewMode('minimal') },
        { label: '전체 정보', type: 'radio', checked: viewMode === 'full', click: () => applyViewMode('full') }
      ]
    },
    {
      label: `크기 · ${scale}%`,
      submenu: [
        { label: '확대 (+5%)', enabled: scale < 200, click: () => applyScale(scale + 5) },
        { label: '축소 (−5%)', enabled: scale > 50, click: () => applyScale(scale - 5) },
        { type: 'separator' },
        ...[50, 75, 100, 125, 150, 175, 200].map(value => ({
          label: value === 100 ? '100% (기본)' : value + '%',
          type: 'checkbox', checked: scale === value, click: () => applyScale(value)
        }))
      ]
    },
    {
      label: '투명도',
      submenu: [1, 0.9, 0.8, 0.7, 0.6, 0.5, 0.4, 0.3].map((value) => ({
        label: `${Math.round(value * 100)}%`,
        type: 'radio',
        checked: Math.abs(opacity - value) < 0.01,
        click: () => applyOpacity(value)
      }))
    },
    { label: locked || hidden ? '위치 이동 허용' : '클릭 통과로 잠그기', click: toggleLock },
    { label: 'Windows 로그인 시 자동 실행', type: 'checkbox', enabled: app.isPackaged && !config.configError, checked: startsAtLogin(), click: (item) => setStartup(item.checked) },
    { label: '자동 업데이트', type: 'checkbox', checked: config.overlay.autoUpdate !== false,
      enabled: app.isPackaged && !config.configError, click: (item) => {
        config.overlay.autoUpdate = item.checked;
        saveConfig(config);
        if (item.checked) checkUpdate();
      } },
    { label: `${checking ? '확인 중…' : updateStatus} (v${app.getVersion()})`,
      enabled: app.isPackaged && !checking, click: () => checkUpdate(true) },
    { label: '지금 새로고침', click: pollDevices },
    { label: '표시 항목', submenu: [
      ...displaySettings().items.map((item) => ({
        label: item.name.replace(/&/g, '&&'), type: 'checkbox', checked: item.visible,
        click: (menuItem) => setDisplay({ id: item.id, visible: menuItem.checked })
      })),
      { type: 'separator' },
      { label: '자세히…', click: () => openSettings('display') }
    ] },
    { label: 'Home Assistant 설정', click: () => openSettings('home') },
    { label: '고급 설정 파일 열기', click: () => shell.openPath(ensureConfig()) },
    { type: 'separator' },
    { label: '종료', click: () => { app.isQuitting = true; app.quit(); } }
  ]));
}

function createTray() {
  tray = new Tray(createTrayIcon(nativeImage));
  tray.setToolTip('Zeno Overlay');
  tray.on('click', () => setHidden(!hidden));
  rebuildTrayMenu();
}

function startServices() {
  clearInterval(pollTimer);
  pollDevices();
  pollTimer = setInterval(pollDevices, Math.max(10, config.overlay.refreshSeconds) * 1000);
  homeAssistant = new HomeAssistantProvider((event) => {
    if (event.type === 'home-assistant') {
      items.set(event.item.id, event.item);
      publishItems();
    } else send('update', event);
  });
  homeAssistant.start(config.homeAssistant);
}

ipcMain.handle('refresh', pollDevices);
ipcMain.on('unlock-overlay', (event) => {
  if (event.sender === unlockWindow?.webContents) unlockOverlay();
});
ipcMain.on('panel-size', (event, mode, width, height) => {
  if (event.sender !== window.webContents || !Object.hasOwn(sizes, mode) || resizing) return;
  if (![width, height].every((value) => Number.isInteger(value) && value >= 20 && value <= 5000)) return;
  if (sizes[mode].width === width && sizes[mode].height === height) return;
  sizes[mode] = { width, height };
  if (viewMode === mode && (window.isVisible() || hidden)) positionWindow();
});
ipcMain.handle('set-locked', (_, value) => applyLock(value));
ipcMain.handle('set-view-mode', (_, value) => applyViewMode(value));
ipcMain.handle('set-opacity', (_, value) => applyOpacity(value));
ipcMain.handle('set-scale', (_, value) => applyScale(value));
ipcMain.handle('open-settings', (_, tab) => openSettings(tab === 'home' ? 'home' : 'display'));
ipcMain.handle('get-display', displaySettings);
ipcMain.handle('set-display', (_, input) => setDisplay(input));
ipcMain.handle('get-ha-settings', () => ({
  url: config.homeAssistant.url || '',
  tokenConfigured: Boolean(config.homeAssistant.token),
  entities: config.homeAssistant.entities || []
}));
ipcMain.handle('discover-ha-entities', async (_, input) => {
  const url = normalizeHomeAssistantUrl(input?.url);
  const token = String(input?.token || '').trim() || config.homeAssistant.token;
  const entities = await discoverEntities(url, token);
  return { url, entities };
});
ipcMain.handle('save-ha-settings', (_, input) => {
  const previousEntities = config.homeAssistant.entities || [];
  const url = normalizeHomeAssistantUrl(input?.url);
  const token = String(input?.token || '').trim() || config.homeAssistant.token;
  if (!token) throw new Error('장기 액세스 토큰을 입력하세요.');
  const entities = Array.isArray(input?.entities) ? input.entities.slice(0, 20).map((entity) => ({
    entityId: String(entity.entityId || '').trim(),
    label: String(entity.label || entity.entityId || '').trim(),
    icon: entity.icon || inferEntityIcon(entity),
    unit: String(entity.unit || '').trim()
  })).filter((entity) => entity.entityId) : [];
  config.homeAssistant = { url, token, entities };
  saveConfig(config);
  restartHomeAssistant(previousEntities);
  return { url, entityCount: entities.length };
});
ipcMain.handle('open-config', () => shell.openPath(configPath()));
ipcMain.handle('get-state', snapshot);
ipcMain.handle('set-startup', (_, enabled) => setStartup(enabled));

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) app.quit();
else {
  app.on('second-instance', () => {
    if (!window) return;
    setHidden(false);
    if (!locked) window.focus();
  });
  app.whenReady().then(() => {
    config = loadConfig();
    try {
      restoreStartup(app, process.execPath, config, saveConfig);
    } catch (error) {
      console.error('Startup registration failed:', error.message);
    }
    createWindow();
    createTray();
    registerShortcuts();
    startServices();
    if (app.isPackaged) {
      checkUpdate();
      updateTimer = setInterval(() => checkUpdate(), 60000);
    }
  });
  app.on('window-all-closed', (event) => event.preventDefault());
  app.on('before-quit', () => {
    app.isQuitting = true;
    clearInterval(pollTimer);
    clearInterval(updateTimer);
    homeAssistant?.stop();
    globalShortcut.unregisterAll();
  });
}

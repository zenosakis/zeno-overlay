'use strict';

const { app, BrowserWindow, screen } = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');

app.whenReady().then(async () => {
  const panel = new BrowserWindow({
    width: 26, height: 26, frame: false, transparent: true, show: false,
    focusable: false, skipTaskbar: true, resizable: false, hasShadow: false
  });
  await panel.loadFile(path.join(__dirname, '../src/renderer/unlock.html'));
  const layout = await panel.webContents.executeJavaScript(`['button','svg'].map(selector => {
    const {x,y,width,height} = document.querySelector(selector).getBoundingClientRect();
    return {width,height,cx:x+width/2,cy:y+height/2};
  })`);
  console.log(screen.getPrimaryDisplay().scaleFactor, panel.getContentBounds(), layout);
  for (const rect of layout) {
    assert.ok(Math.abs(rect.cx - 13) < 0.6 && Math.abs(rect.cy - 13) < 0.6);
    assert.ok(rect.width <= 26.1 && rect.height <= 26.1);
  }
  const overlay = new BrowserWindow({
    show: false, frame: false, transparent: true, resizable: false,
    webPreferences: { preload: path.join(__dirname, '../src/main/preload.js') }
  });
  const { ipcMain } = require('electron');
  ipcMain.on('panel-size', () => {});
  ipcMain.handle('get-state', () => ({ items: [], locked: false, scale: 100, factor: 1, viewMode: 'full' }));
  await overlay.loadFile(path.join(__dirname, '../src/renderer/index.html'));
  await overlay.webContents.executeJavaScript(`new Promise(resolve => {
    if (document.body.dataset.viewMode) return resolve(true);
    new MutationObserver(() => resolve(true)).observe(document.body, { attributes: true });
    setTimeout(() => resolve(false), 1000);
  })`);
  for (const [viewMode, width, height, factor] of [
    ['battery', 320, 34, 0.5], ['minimal', 320, 58, 1.5], ['full', 370, 0, 2], ['battery', 0, 34, 1]
  ]) {
    const crowded = viewMode === 'battery' && !width;
    overlay.setSize(Math.ceil((width || 700) * factor), Math.ceil((height || 420) * factor));
    const items = viewMode === 'minimal' ? [
      { id: 'sensor.dryer', source: 'home', name: '의류건조기 남은 시간', value: '123분 후' },
      { id: 'sensor.washer', source: 'home', name: '트롬 남은 시간', value: '123분 후' }
    ] : [];
    if (viewMode !== 'full') items.push(
      { id: 'buds', kind: 'earbuds', online: true, parts: { left: 100, right: 100 } },
      { id: 'mouse', kind: 'mouse', online: true, level: 100 }
    );
    if (crowded) items.push(
      { id: 'pad', kind: 'gamepad', name: 'Vader', online: true, level: 100 },
      { id: 'bt1', kind: 'headset', name: 'A very long Bluetooth headset name', online: true, level: 100 },
      { id: 'bt2', kind: 'headset', name: 'WH-1000XM5', online: false, level: 100 }
    );
    overlay.webContents.send('snapshot', { homeConfigured: true, items, locked: false, factor, scale: factor * 100, viewMode });
    // The snapshot message and executeJavaScript are not ordered, so wait until it is rendered.
    assert.ok(await overlay.webContents.executeJavaScript(`new Promise(resolve => {
      const started = Date.now();
      const check = () => {
        const cells = document.querySelectorAll('.battery-summary span[title]').length;
        if (document.body.dataset.viewMode === '${viewMode}' && document.querySelector('#scale').value === '${factor * 100}' &&
            cells === ${viewMode === 'full' ? 0 : crowded ? 6 : 3}) resolve(true);
        else if (Date.now() - started > 3000) resolve(false);
        else setTimeout(check, 10);
      };
      check();
    })`));
    const size = await overlay.webContents.executeJavaScript(`(() => {
      const rect = document.querySelector('.shell').getBoundingClientRect();
      return [rect.width, rect.height, !!document.elementFromPoint(rect.width / 2, rect.height - 5)?.closest('.shell')];
    })()`);
    console.log(viewMode, size);
    if (width) assert.ok(Math.abs(size[0] - width * factor) < 1);
    else if (crowded) assert.ok(size[0] > 320 && size[0] < 700);
    if (height) assert.ok(Math.abs(size[1] - height * factor) < 2);
    else assert.ok(size[1] >= 180 * factor);
    assert.ok(size[2]);
    const grips = await overlay.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.grip'), grip => {
      const rect = grip.getBoundingClientRect();
      const hit = document.elementFromPoint(rect.x + rect.width / 2, rect.y + rect.height / 2);
      return hit === grip || [hit?.className, rect.x, rect.y, innerWidth, innerHeight];
    })`);
    assert.deepEqual(grips, [true, true, true, true]);
    if (viewMode !== 'full') {
      assert.ok(await overlay.webContents.executeJavaScript(`!document.querySelector('.summary-mark') &&
        Array.from(document.querySelectorAll('.battery-summary span')).every(cell => cell.scrollWidth <= cell.clientWidth)`));
    }
    if (viewMode === 'minimal') {
      assert.ok(await overlay.webContents.executeJavaScript(`Array.from(document.querySelectorAll('.summary-home small')).every(label => label.scrollWidth <= label.clientWidth)`));
    }
  }
  overlay.destroy();
  panel.destroy();
  app.exit(0);
}).catch(error => {
  console.error(error.message);
  app.exit(1);
});

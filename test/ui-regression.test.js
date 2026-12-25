'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const styles = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'styles.css'), 'utf8');
const markup = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
const settingsMarkup = fs.readFileSync(path.join(__dirname, '..', 'src', 'settings', 'index.html'), 'utf8');
const settingsRenderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'settings', 'app.js'), 'utf8');

test('the window shell is not draggable so interactive controls keep pointer input', () => {
  const shellRule = styles.match(/\.shell\s*\{([^}]*)\}/)?.[1] ?? '';
  const topbarRule = styles.match(/\.topbar\s*\{([^}]*)\}/)?.[1] ?? '';
  const opacityRule = styles.match(/\.opacity-control input\s*\{([^}]*)\}/)?.[1] ?? '';

  assert.doesNotMatch(shellRule, /-webkit-app-region:\s*drag/);
  assert.match(topbarRule, /-webkit-app-region:\s*drag/);
  assert.match(opacityRule, /pointer-events:\s*auto/);
  assert.match(styles, /input[^{}]*\{[^}]*-webkit-app-region:\s*no-drag/);
});

test('battery, minimal, and full display modes are all wired to the renderer', () => {
  for (const mode of ['battery', 'minimal', 'full']) {
    assert.match(markup, new RegExp(`data-mode=["']${mode}["']`));
    assert.match(renderer, new RegExp(`["']${mode}["']`));
  }
  assert.match(markup, /id=["']battery-summary["']/);
  assert.match(markup, /id=["']summary-home["']/);
});

test('Home Assistant setup supports discovery, filtering, selection, and save', () => {
  assert.match(settingsMarkup, /id=["']ha-url["']/);
  assert.match(settingsMarkup, /id=["']ha-token["']/);
  assert.match(settingsMarkup, /id=["']entity-list["']/);
  assert.match(settingsRenderer, /discoverHomeAssistantEntities/);
  assert.match(settingsRenderer, /saveHomeAssistantSettings/);
});
function rendererContext() {
  const node = { addEventListener() {} };
  const context = {
    document: { querySelector: () => node, querySelectorAll: () => [] },
    window: { zeno: { onSnapshot() {}, onUpdate() {}, getState: () => ({ then() {} }) } },
    setInterval() {},
    Date: class extends Date { static now() { return Date.parse('2026-12-20T17:10:19+09:00'); } }
  };
  require('node:vm').runInNewContext(renderer, context);
  return context;
}

test('INZONE clears stale levels on disconnect and displays only connected buds', () => {
  const context = rendererContext();
  const item = { online: false, parts: { left: 34, right: null, case: 93 } };
  const offline = context.renderInzone(item);
  assert.match(offline, /연결 끊김/);
  assert.equal(offline.match(/<strong>—/g).length, 3);
  assert.equal(offline.match(/width="0%"/g).length, 2);
  assert.equal(context.inzoneLevels(item).left, undefined);
  item.online = true;
  assert.match(context.renderInzone(item), /<strong>34%/);
  assert.doesNotMatch(context.renderInzone(item), /93%/);
  item.parts.right = 0;
  assert.match(context.renderInzone(item), /<strong>0%/);
  assert.match(context.renderInzone(item), /93%/);
});

test('summary omits the case and remaining times count down in both views', () => {
  const context = rendererContext();
  const dryer = { name: '의류건조기 남은 시간', value: '2026-12-20T08:25:18+00:00' };
  for (const full of [false, true]) assert.match(context.entityValue(dryer, full), />15분 후</);
  assert.equal(context.remainingText(1000, 2000), '0분 후');
  assert.equal(context.entityValue({ ...dryer, value: 'unknown' }), '—');
  assert.doesNotMatch(renderer, /<small>CASE<\/small>/);
  assert.match(renderer, /CHARGING CASE/);
});

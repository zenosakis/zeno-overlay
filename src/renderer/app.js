'use strict';

const state = { items: [], homeConfigured: false, homeVisible: true, locked: false, viewMode: 'full', opacity: 0.96, settingsOpen: false };
const viewModes = ['battery', 'minimal', 'full'];
const icons = {
  earbuds: '◖◗', mouse: '⌁',
  gamepad: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M7 7h10a5 5 0 0 1 4.8 6.2l-.9 3.4a2.3 2.3 0 0 1-4 .9L15 15H9l-1.9 2.5a2.3 2.3 0 0 1-4-.9l-.9-3.4A5 5 0 0 1 7 7zM8 9.5v3M6.5 11h3M16 11h.01"/></svg>',
  headset: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M4 15v-3a8 8 0 0 1 16 0v3"/><rect x="3" y="14" width="4" height="6" rx="1.5"/><rect x="17" y="14" width="4" height="6" rx="1.5"/></svg>',
  keyboard: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="2.5" y="6" width="19" height="12" rx="2"/><path d="M6.5 10h.01M10 10h.01M14 10h.01M17.5 10h.01M8 14h8"/></svg>',
  device: '<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><rect x="3" y="8" width="16" height="9" rx="2"/><path d="M21.5 11v3M6.5 11v3M9.5 11v3"/></svg>'
};
const summaryLabels = { mouse: 'MOUSE', gamepad: 'PAD', headset: 'HEAD', keyboard: 'KEY' };

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;' }[character]));
}

function percent(value) {
  return Number.isFinite(value) ? `${value}%` : '—';
}

function inzoneLevels(item) {
  if (!item?.online) return {};
  const { left, right, case: caseLevel } = item.parts || {};
  return { left, right, caseLevel: Number.isFinite(left) && Number.isFinite(right) ? caseLevel : null };
}

function renderBud(label, level) {
  const available = Number.isFinite(level);
  return `<div class="bud-level ${available && level <= 20 ? 'low' : ''}">
    <small>${label}</small><strong>${percent(level)}</strong>
    <svg class="level-bar" aria-hidden="true"><rect width="${available ? level : 0}%" height="100%"/></svg>
  </div>`;
}

function renderInzone(item) {
  const { left, right, caseLevel } = inzoneLevels(item);
  const status = item.online ? '2.4 GHz 연결됨' : (item.status || '연결 끊김');
  return `<article class="device-card inzone-card ${item.online ? '' : 'offline'}">
    <div class="inzone-head">
      <div class="device-icon">${icons.earbuds}</div>
      <div class="device-copy"><div class="device-name">${escapeHtml(item.name)}</div><div class="device-detail">${escapeHtml(status)}</div></div>
    </div>
    <div class="buds-levels">
      ${renderBud('LEFT', left)}
      <div class="buds-divider"></div>
      ${renderBud('RIGHT', right)}
    </div>
    <div class="case-level"><span class="case-icon">▰</span><span class="case-label">CHARGING CASE</span><strong>${percent(caseLevel)}</strong></div>
  </article>`;
}

function renderDevice(item) {
  if (item.kind === 'earbuds') return renderInzone(item);
  const level = Number.isFinite(item.level) ? item.level : null;
  const circumference = 138;
  const offset = level === null ? circumference : circumference * (1 - level / 100);
  const detail = item.online ? (item.status || (item.charging ? '충전 중' : '연결됨') + (item.approximate ? ' · 대략적인 잔량' : '')) : (item.status || '연결 끊김');
  return `<article class="device-card ${item.online ? '' : 'offline'}">
    <div class="device-icon">${icons[item.kind] || icons.device}</div>
    <div class="device-copy"><div class="device-name">${escapeHtml(item.name)}</div><div class="device-detail">${escapeHtml(detail)}</div></div>
    <div class="battery ${level !== null && level <= 20 ? 'low' : ''}">
      <svg viewBox="0 0 52 52"><circle class="track" cx="26" cy="26" r="22"/><circle class="value" cx="26" cy="26" r="22" stroke-dasharray="${circumference}" stroke-dashoffset="${offset}"/></svg>
      <span>${level === null ? (item.charging ? 'ϟ' : '—') : `${level}%`}</span>
    </div>
  </article>`;
}

function remainingText(end, now = Date.now()) {
  return Math.max(0, Math.ceil((end - now) / 60000)) + '분 후';
}

function entityValue(item, full = false) {
  if (/남은\s*시간|remaining_time|completion_time/i.test(item.name + ' ' + item.id)) {
    if (['unknown', 'unavailable'].includes(item.value)) return '—';
    const end = Date.parse(item.value);
    if (/^\d{4}-\d{2}-\d{2}T/.test(item.value) && Number.isFinite(end)) {
      return `<time data-end="${end}">${remainingText(end)}</time>`;
    }
  }
  const unit = escapeHtml(item.unit);
  return escapeHtml(item.value) + (full ? `<small>${unit}</small>` : unit);
}

function summaryCells(devices) {
  const labels = devices.map((item) => summaryLabels[item.kind] || item.name);
  return devices.flatMap((item, index) => {
    if (item.kind === 'earbuds') {
      const { left, right } = inzoneLevels(item);
      return [['L', left, item], ['R', right, item]];
    }
    const shared = labels.indexOf(labels[index]) !== labels.lastIndexOf(labels[index]);
    return [[shared ? item.name : labels[index], item.level, item]];
  }).map(([label, level, item]) => `<span class="${item.online ? '' : 'offline'}" title="${escapeHtml(item.name)}"><small>${escapeHtml(label)}</small><strong>${item.charging && !Number.isFinite(level) ? 'ϟ' : percent(level)}</strong></span>`).join('');
}

function render() {
  const devices = state.items.filter((item) => item.source !== 'home');
  const entities = state.items.filter((item) => item.source === 'home');
  document.querySelector('#devices').innerHTML = devices.map(renderDevice).join('');
  document.querySelector('#entities').innerHTML = entities.map((item) => `<article class="entity"><div class="entity-name">${escapeHtml(item.name)}</div><div class="entity-value">${entityValue(item, true)}</div></article>`).join('');
  document.querySelector('#battery-summary').innerHTML = summaryCells(devices) || '<span class="summary-empty">표시할 배터리 없음</span>';
  const showHome = state.homeVisible && (entities.length > 0 || !state.homeConfigured);
  document.querySelector('#home').classList.toggle('hidden', !showHome);
  document.querySelector('#summary-home').classList.toggle('hidden', !showHome);
  document.querySelector('#summary-home').innerHTML = entities.length
    ? entities.map((item) => `<span><small>${escapeHtml(item.name)}</small><strong>${entityValue(item)}</strong></span>`).join('')
    : '<span class="summary-empty">HOME ASSISTANT 연결 없음</span>';
  document.querySelector('.shell').classList.toggle('settings-open', state.settingsOpen);
  document.querySelector('#setup-ha').classList.toggle('hidden', entities.length > 0);
  document.querySelector('#ha-status').classList.toggle('online', entities.length > 0);
  document.body.classList.toggle('locked', state.locked);
  document.body.dataset.viewMode = state.viewMode;
  document.querySelector('#lock-hint').classList.toggle('visible', state.locked);
  document.querySelector('#quick-settings').classList.toggle('hidden', !state.settingsOpen);
  document.querySelectorAll('[data-mode]').forEach((button) => button.classList.toggle('active', button.dataset.mode === state.viewMode));
  const opacityPercent = Math.round(state.opacity * 100);
  document.querySelector('#opacity-value').textContent = `${opacityPercent}%`;
  if (document.activeElement !== document.querySelector('#opacity')) document.querySelector('#opacity').value = opacityPercent;
}

function updateScale({ scale, factor }) {
  document.querySelector('.shell').style.transform = 'scale(' + factor + ')';
  document.querySelector('#scale').value = scale;
  document.querySelector('#scale-value').textContent = scale + '%';
}

function applyItems({ items, homeConfigured = false, homeVisible = true }) {
  Object.assign(state, { items, homeConfigured, homeVisible });
}

function applySnapshot(snapshot) {
  updateScale(snapshot);
  applyItems(snapshot);
  state.locked = snapshot.locked;
  document.querySelector('#startup').checked = snapshot.startup;
  document.querySelector('#startup').disabled = !snapshot.canSetStartup;
  state.viewMode = snapshot.viewMode || 'full';
  state.opacity = snapshot.opacity ?? 0.96;
  if (snapshot.configError) showNotice(`설정 오류: ${snapshot.configError}`);
  render();
}

function showNotice(message) {
  const notice = document.querySelector('#notice');
  notice.textContent = message;
  notice.classList.remove('hidden');
}

let receivedSnapshot = false;
window.zeno.onSnapshot(snapshot => {
  receivedSnapshot = true;
  applySnapshot(snapshot);
});
window.zeno.onUpdate((event) => {
  if (event.type === 'scale') return updateScale(event);
  if (event.type === 'items') applyItems(event);
  if (event.type === 'locked') {
    state.locked = event.locked;
    if (event.locked) state.settingsOpen = false;
  }
  if (event.type === 'view-mode') {
    state.viewMode = event.viewMode;
    state.settingsOpen = false;
  }
  if (event.type === 'startup') {
    document.querySelector('#startup').checked = event.startup;
    if (event.failed) showNotice('Windows 시작 앱 설정을 확인하세요.');
  }
  if (event.type === 'opacity') state.opacity = event.opacity;
  if (event.type === 'home-assistant-error') showNotice(event.message);
  render();
});
window.zeno.getState().then(snapshot => {
  if (!receivedSnapshot) applySnapshot(snapshot);
});
document.querySelector('#refresh').addEventListener('click', () => window.zeno.refresh());
document.querySelector('#startup').addEventListener('change', async (event) => {
  const checkbox = event.target;
  checkbox.disabled = true;
  try {
    checkbox.checked = await window.zeno.setStartup(checkbox.checked);
  } catch {
    checkbox.checked = !checkbox.checked;
    showNotice('자동 실행 설정을 변경하지 못했습니다.');
  } finally {
    checkbox.disabled = false;
  }
});
for (const selector of ['#lock', '#summary-lock']) {
  const button = document.querySelector(selector);
  button.innerHTML = '<svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.7"><path d="M5 8V5a4 4 0 0 1 8 0"/><rect x="3" y="8" width="12" height="9" rx="2"/><path d="M9 11v3"/></svg>';
  button.addEventListener('click', () => window.zeno.setLocked(true));
}
function cycleViewMode() {
  const index = viewModes.indexOf(state.viewMode);
  window.zeno.setViewMode(viewModes[(index + 1) % viewModes.length]);
}
document.querySelector('#view-mode').addEventListener('click', cycleViewMode);
document.querySelector('#summary-mode').addEventListener('click', cycleViewMode);
document.querySelectorAll('[data-mode]').forEach((button) => button.addEventListener('click', () => window.zeno.setViewMode(button.dataset.mode)));
document.querySelector('#settings').addEventListener('click', () => { state.settingsOpen = !state.settingsOpen; render(); });
document.querySelector('#display-settings').addEventListener('click', () => window.zeno.openSettings('display'));
document.querySelector('#advanced-settings').addEventListener('click', () => window.zeno.openSettings('home'));
document.querySelector('#setup-ha').addEventListener('click', () => window.zeno.openSettings('home'));

document.querySelector('#scale').addEventListener('input', (event) => {
  document.querySelector('#scale-value').textContent = event.target.value + '%';
});
document.querySelector('#scale').addEventListener('change', (event) => window.zeno.setScale(Number(event.target.value)));
document.querySelector('#reset-scale').addEventListener('click', () => window.zeno.setScale(100));

document.querySelectorAll('.grip').forEach(grip => {
  grip.addEventListener('pointerdown', event => {
    if (state.locked || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    grip.setPointerCapture(event.pointerId);
    window.zeno.resizeCorner('start', { corner: grip.dataset.corner, x: event.screenX, y: event.screenY });
  });
  grip.addEventListener('pointermove', event => {
    if (!grip.hasPointerCapture(event.pointerId)) return;
    window.zeno.resizeCorner('move', { x: event.screenX, y: event.screenY });
  });
  grip.addEventListener('lostpointercapture', () => window.zeno.resizeCorner('end'));
});

let opacityTimer;
document.querySelector('#opacity').addEventListener('input', (event) => {
  state.opacity = Number(event.target.value) / 100;
  document.querySelector('#opacity-value').textContent = `${event.target.value}%`;
  clearTimeout(opacityTimer);
  opacityTimer = setTimeout(() => window.zeno.setOpacity(state.opacity), 80);
});

function tick() {
  document.querySelectorAll('time[data-end]').forEach((element) => {
    const text = remainingText(Number(element.dataset.end));
    if (element.textContent !== text) element.textContent = text;
  });
  document.querySelector('#clock').textContent = new Intl.DateTimeFormat('ko-KR', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date());
}
tick();
setInterval(tick, 1000);

const panel = document.querySelector('.shell');
if (typeof ResizeObserver !== 'undefined') {
  new ResizeObserver(([{ borderBoxSize: [box] }]) => {
    if (document.body.dataset.viewMode) window.zeno.panelSize(document.body.dataset.viewMode, Math.ceil(box.inlineSize), Math.ceil(box.blockSize));
  }).observe(panel, { box: 'border-box' });
}

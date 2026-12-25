'use strict';

const state = { entities: [], selected: new Map(), tokenConfigured: false, busy: false };

const elements = {
  url: document.querySelector('#ha-url'),
  token: document.querySelector('#ha-token'),
  connect: document.querySelector('#connect'),
  status: document.querySelector('#status'),
  list: document.querySelector('#entity-list'),
  search: document.querySelector('#search'),
  domain: document.querySelector('#domain-filter'),
  count: document.querySelector('#entity-count'),
  selectedCount: document.querySelector('#selected-count'),
  save: document.querySelector('#save')
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', "'":'&#39;', '"':'&quot;' }[character]));
}

function showStatus(message, error = false) {
  elements.status.textContent = message;
  elements.status.className = `status visible${error ? ' error' : ''}`;
}

function setBusy(value) {
  state.busy = value;
  elements.connect.disabled = value;
  elements.save.disabled = value;
  elements.connect.textContent = value ? '연결 중…' : '연결하고 엔티티 불러오기';
}

function renderDomains() {
  const current = elements.domain.value;
  const domains = [...new Set(state.entities.map((entity) => entity.domain).filter(Boolean))].sort();
  elements.domain.innerHTML = '<option value="">모든 종류</option>' + domains.map((domain) => `<option value="${escapeHtml(domain)}">${escapeHtml(domain)}</option>`).join('');
  if (domains.includes(current)) elements.domain.value = current;
}

function renderEntities() {
  const query = elements.search.value.trim().toLowerCase();
  const domain = elements.domain.value;
  const filtered = state.entities.filter((entity) => (!domain || entity.domain === domain) && (!query || `${entity.name} ${entity.entityId}`.toLowerCase().includes(query)));
  elements.count.textContent = `전체 ${state.entities.length}개 · 검색 결과 ${filtered.length}개`;
  elements.selectedCount.textContent = `선택 ${state.selected.size}개`;
  if (!filtered.length) {
    elements.list.innerHTML = '<div class="empty">조건에 맞는 엔티티가 없습니다.</div>';
    return;
  }
  elements.list.innerHTML = filtered.slice(0, 500).map((entity) => {
    const selected = state.selected.has(entity.entityId);
    return `<label class="entity-row ${selected ? 'selected' : ''}">
      <input type="checkbox" data-entity-id="${escapeHtml(entity.entityId)}" ${selected ? 'checked' : ''}>
      <span class="entity-name">${escapeHtml(entity.name)}</span>
      <span class="entity-id">${escapeHtml(entity.entityId)}</span>
      <span class="entity-state">${escapeHtml(entity.state)}${entity.unit ? ` ${escapeHtml(entity.unit)}` : ''}</span>
    </label>`;
  }).join('');
  elements.list.querySelectorAll('[data-entity-id]').forEach((checkbox) => checkbox.addEventListener('change', () => {
    const entity = state.entities.find((item) => item.entityId === checkbox.dataset.entityId);
    if (checkbox.checked) state.selected.set(entity.entityId, { ...entity, label: entity.name });
    else state.selected.delete(checkbox.dataset.entityId);
    renderEntities();
  }));
}

async function loadSettings() {
  const saved = await window.zeno.getHomeAssistantSettings();
  elements.url.value = saved.url || 'http://homeassistant.local:8123';
  state.tokenConfigured = saved.tokenConfigured;
  if (saved.tokenConfigured) elements.token.placeholder = '저장된 토큰 사용 중 · 변경할 때만 입력';
  for (const entity of saved.entities || []) state.selected.set(entity.entityId, entity);
  elements.selectedCount.textContent = `선택 ${state.selected.size}개`;
}

async function discover() {
  setBusy(true);
  showStatus('Home Assistant에 연결하고 있습니다…');
  try {
    const result = await window.zeno.discoverHomeAssistantEntities({ url: elements.url.value, token: elements.token.value });
    elements.url.value = result.url;
    state.entities = result.entities;
    for (const [entityId, saved] of state.selected) {
      const discovered = state.entities.find((entity) => entity.entityId === entityId);
      if (discovered) state.selected.set(entityId, { ...discovered, label: saved.label || discovered.name, unit: saved.unit || discovered.unit });
    }
    renderDomains();
    renderEntities();
    showStatus(`연결되었습니다. ${result.entities.length}개의 엔티티를 불러왔습니다.`);
  } catch (error) {
    showStatus(error.message || String(error), true);
  } finally {
    setBusy(false);
  }
}

async function save() {
  setBusy(true);
  try {
    const result = await window.zeno.saveHomeAssistantSettings({
      url: elements.url.value,
      token: elements.token.value,
      entities: [...state.selected.values()]
    });
    elements.url.value = result.url;
    elements.token.value = '';
    state.tokenConfigured = true;
    elements.token.placeholder = '저장된 토큰 사용 중 · 변경할 때만 입력';
    showStatus(`${result.entityCount}개 항목을 저장했습니다. 오버레이에 즉시 반영됩니다.`);
  } catch (error) {
    showStatus(error.message || String(error), true);
  } finally {
    setBusy(false);
  }
}

elements.connect.addEventListener('click', discover);
elements.save.addEventListener('click', save);
elements.search.addEventListener('input', renderEntities);
elements.domain.addEventListener('change', renderEntities);
document.querySelector('#close').addEventListener('click', () => window.close());
document.querySelector('#cancel').addEventListener('click', () => window.close());

const kindNames = { earbuds: '이어폰', headset: '헤드셋', mouse: '마우스', keyboard: '키보드', gamepad: '게임패드', device: '기타 장치' };

function selectTab(tab) {
  document.querySelectorAll('[data-tab]').forEach((button) => button.setAttribute('aria-selected', button.dataset.tab === tab));
  document.querySelectorAll('[data-panel]').forEach((panel) => { panel.hidden = panel.dataset.panel !== tab; });
}

function displayState(item) {
  if (item.group === 'home') return '';
  if (!item.online) return item.status || '연결 끊김';
  if (item.parts) return `L ${item.parts.left ?? '—'}% · R ${item.parts.right ?? '—'}%`;
  return Number.isFinite(item.level) ? `${item.level}%` : (item.status || '연결됨');
}

function renderDisplay(display) {
  document.querySelector('#auto-add').checked = display.autoAdd;
  document.querySelector('#hide-offline').checked = display.hideOffline;
  const homeVisible = display.items.find((item) => item.id === 'home-assistant')?.visible;
  const row = (item) => `<label class="display-row ${item.visible ? 'selected' : ''}">
    <input type="checkbox" data-item-id="${escapeHtml(item.id)}" ${item.visible ? 'checked' : ''} ${item.group === 'home' && item.id !== 'home-assistant' && !homeVisible ? 'disabled' : ''}>
    <span class="entity-name">${escapeHtml(item.name)}</span>
    <span class="entity-id">${escapeHtml(item.group === 'home' ? '' : kindNames[item.kind] || kindNames.device)}</span>
    <span class="entity-state ${item.online ? '' : 'muted'}">${escapeHtml(displayState(item))}</span>
  </label>`;
  const devices = display.items.filter((item) => item.group === 'device');
  const list = document.querySelector('#display-list');
  const focused = document.activeElement?.dataset?.itemId;
  list.innerHTML = '<h3>배터리 장치</h3>' +
    (devices.map(row).join('') || '<div class="empty">배터리 잔량을 알려주는 장치를 찾지 못했습니다.</div>') +
    '<h3>Home Assistant</h3>' + display.items.filter((item) => item.group === 'home').map(row).join('');
  list.querySelectorAll('[data-item-id]').forEach((checkbox) => {
    checkbox.addEventListener('change', () => updateDisplay({ id: checkbox.dataset.itemId, visible: checkbox.checked }));
    if (checkbox.dataset.itemId === focused) checkbox.focus();
  });
}

async function updateDisplay(input) {
  renderDisplay(await window.zeno.setDisplay(input));
}

window.zeno.onUpdate((event) => {
  if (event.type === 'display') renderDisplay(event.display);
  if (event.type === 'tab') selectTab(event.tab);
});
document.querySelectorAll('[data-tab]').forEach((button) => button.addEventListener('click', () => selectTab(button.dataset.tab)));
document.querySelector('#auto-add').addEventListener('change', (event) => updateDisplay({ autoAdd: event.target.checked }));
document.querySelector('#hide-offline').addEventListener('change', (event) => updateDisplay({ hideOffline: event.target.checked }));
document.querySelector('#rescan').addEventListener('click', async (event) => {
  event.target.disabled = true;
  try { await window.zeno.refresh(); } finally { event.target.disabled = false; }
});
selectTab(location.hash === '#home' ? 'home' : 'display');
window.zeno.getDisplay().then(renderDisplay);

loadSettings().catch((error) => showStatus(error.message || String(error), true));

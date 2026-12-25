'use strict';

const WebSocket = require('ws');

function normalizeHomeAssistantUrl(value) {
  const candidate = String(value || '').trim();
  if (!candidate) return '';
  const withProtocol = /^https?:\/\//i.test(candidate) ? candidate : `http://${candidate}`;
  const parsed = new URL(withProtocol);
  if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('HTTP 또는 HTTPS 주소를 입력하세요.');
  return parsed.origin;
}

function websocketUrl(value) {
  const parsed = new URL(normalizeHomeAssistantUrl(value));
  parsed.protocol = parsed.protocol === 'https:' ? 'wss:' : 'ws:';
  parsed.pathname = '/api/websocket';
  return parsed.toString();
}

function discoverEntities(url, token, timeoutMs = 10000) {
  return new Promise((resolve, reject) => {
    if (!String(token || '').trim()) {
      reject(new Error('장기 액세스 토큰을 입력하세요.'));
      return;
    }

    let socket;
    let finished = false;
    const finish = (error, value) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      socket?.close();
      if (error) reject(error);
      else resolve(value);
    };
    const timer = setTimeout(() => finish(new Error('Home Assistant 응답 시간이 초과되었습니다.')), timeoutMs);

    try {
      socket = new WebSocket(websocketUrl(url));
    } catch (error) {
      finish(error);
      return;
    }

    socket.on('message', (raw) => {
      let message;
      try { message = JSON.parse(raw.toString()); } catch (_) { return; }
      if (message.type === 'auth_required') {
        socket.send(JSON.stringify({ type: 'auth', access_token: token }));
      } else if (message.type === 'auth_ok') {
        socket.send(JSON.stringify({ id: 1, type: 'get_states' }));
      } else if (message.type === 'auth_invalid') {
        finish(new Error('토큰 인증에 실패했습니다. 장기 액세스 토큰을 확인하세요.'));
      } else if (message.type === 'result' && message.id === 1) {
        if (!message.success) {
          finish(new Error(message.error?.message || '엔티티 목록을 가져오지 못했습니다.'));
          return;
        }
        const entities = (message.result || []).map((item) => ({
          entityId: item.entity_id,
          name: item.attributes?.friendly_name || item.entity_id,
          state: item.state,
          unit: item.attributes?.unit_of_measurement || '',
          deviceClass: item.attributes?.device_class || '',
          domain: String(item.entity_id || '').split('.')[0]
        })).sort((a, b) => a.name.localeCompare(b.name, 'ko'));
        finish(null, entities);
      }
    });
    socket.on('error', () => finish(new Error('Home Assistant에 연결할 수 없습니다.')));
    socket.on('close', () => {
      if (!finished) finish(new Error('Home Assistant 연결이 종료되었습니다.'));
    });
  });
}

class HomeAssistantProvider {
  constructor(onUpdate) {
    this.onUpdate = onUpdate;
    this.socket = null;
    this.reconnectTimer = null;
    this.stopped = false;
    this.config = null;
    this.states = new Map();
  }

  start(config) {
    this.stop();
    this.stopped = false;
    this.config = config;
    if (!config?.url || !config?.token || !config?.entities?.length) return;
    this.connect();
  }

  stop() {
    this.stopped = true;
    clearTimeout(this.reconnectTimer);
    this.socket?.close();
    this.socket = null;
  }

  connect() {
    const socket = new WebSocket(websocketUrl(this.config.url));
    this.socket = socket;
    let authenticated = false;

    socket.on('message', (raw) => {
      const message = JSON.parse(raw.toString());
      if (message.type === 'auth_required') {
        socket.send(JSON.stringify({ type: 'auth', access_token: this.config.token }));
      } else if (message.type === 'auth_ok') {
        authenticated = true;
        socket.send(JSON.stringify({ id: 1, type: 'subscribe_entities', entity_ids: this.config.entities.map((e) => e.entityId) }));
      } else if (message.type === 'event' && message.id === 1) {
        this.processEntityEvent(message.event);
      } else if (message.type === 'auth_invalid') {
        this.onUpdate({ type: 'home-assistant-error', message: 'Home Assistant 인증에 실패했습니다.' });
      }
    });
    socket.on('error', () => {
      if (!authenticated) this.onUpdate({ type: 'home-assistant-error', message: 'Home Assistant에 연결할 수 없습니다.' });
    });
    socket.on('close', () => {
      if (!this.stopped) this.reconnectTimer = setTimeout(() => this.connect(), 10000);
    });
  }

  processEntityEvent(event) {
    for (const [entityId, state] of Object.entries(event?.a || {})) {
      this.states.set(entityId, state);
      this.emitEntity(entityId, state);
    }
    for (const [entityId, change] of Object.entries(event?.c || {})) {
      const previous = this.states.get(entityId) || {};
      const added = change?.['+'] || {};
      const next = { ...previous, ...added, a: { ...(previous.a || {}), ...(added.a || {}) } };
      const removedKeys = Array.isArray(change?.['-']) ? change['-'] : Object.keys(change?.['-'] || {});
      for (const key of removedKeys) delete next[key];
      this.states.set(entityId, next);
      this.emitEntity(entityId, next);
    }
    const removedEntities = Array.isArray(event?.r) ? event.r : Object.keys(event?.r || {});
    for (const entityId of removedEntities) this.states.delete(entityId);
  }

  emitEntity(entityId, state) {
    const item = this.config.entities.find((entity) => entity.entityId === entityId);
    if (!item) return;
    this.onUpdate({
      type: 'home-assistant',
      item: {
        id: entityId,
        source: 'home',
        kind: item.icon || 'home',
        name: item.label || state?.a?.friendly_name || entityId,
        value: state?.s ?? state?.state ?? '—',
        unit: item.unit || state?.a?.unit_of_measurement || '',
        online: true,
        updatedAt: new Date().toISOString()
      }
    });
  }
}

module.exports = { HomeAssistantProvider, normalizeHomeAssistantUrl, discoverEntities };

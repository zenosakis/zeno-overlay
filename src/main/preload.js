'use strict';

const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('zeno', {
  onSnapshot: (callback) => ipcRenderer.on('snapshot', (_, value) => callback(value)),
  onUpdate: (callback) => ipcRenderer.on('update', (_, value) => callback(value)),
  refresh: () => ipcRenderer.invoke('refresh'),
  panelSize: (mode, width, height) => ipcRenderer.send('panel-size', mode, width, height),
  setLocked: (locked) => ipcRenderer.invoke('set-locked', locked),
  setStartup: (enabled) => ipcRenderer.invoke('set-startup', enabled),
  setViewMode: (viewMode) => ipcRenderer.invoke('set-view-mode', viewMode),
  setOpacity: (opacity) => ipcRenderer.invoke('set-opacity', opacity),
  setScale: (scale) => ipcRenderer.invoke('set-scale', scale),
  resizeCorner: (phase, pointer) => ipcRenderer.send('corner-resize', phase, pointer),
  openSettings: (tab) => ipcRenderer.invoke('open-settings', tab),
  getDisplay: () => ipcRenderer.invoke('get-display'),
  setDisplay: (input) => ipcRenderer.invoke('set-display', input),
  getHomeAssistantSettings: () => ipcRenderer.invoke('get-ha-settings'),
  discoverHomeAssistantEntities: (input) => ipcRenderer.invoke('discover-ha-entities', input),
  saveHomeAssistantSettings: (input) => ipcRenderer.invoke('save-ha-settings', input),
  openConfig: () => ipcRenderer.invoke('open-config'),
  getState: () => ipcRenderer.invoke('get-state')
});

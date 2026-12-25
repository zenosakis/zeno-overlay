'use strict';

const { ipcRenderer } = require('electron');

window.addEventListener('DOMContentLoaded', () => {
  ipcRenderer.on('unlock-scale', (_, factor) => {
    const button = document.querySelector('button');
    button.style.transformOrigin = 'top left';
    button.style.transform = 'scale(' + factor + ')';
  });
  document.querySelector('button').addEventListener('click', () => ipcRenderer.send('unlock-overlay'));
});

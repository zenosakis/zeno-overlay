'use strict';

const { readInzone } = require('./inzone');
const { readLogitech } = require('./logitech');
const { readFlydigi } = require('./flydigi');
const { readWindows } = require('./windows');

// Each reader resolves to a list of
// { id, kind, name, level, online, charging?, approximate?, parts?, status?, updatedAt }.
const readers = { inzone: readInzone, logitech: readLogitech, flydigi: readFlydigi, windows: readWindows };

async function scanDevices(sources = readers) {
  return Promise.all(Object.entries(sources).map(async ([provider, read]) => {
    try {
      return { provider, devices: await read() };
    } catch (error) {
      console.error(`${provider} scan failed:`, error.message);
      return { provider, devices: [] };
    }
  }));
}

module.exports = { scanDevices };

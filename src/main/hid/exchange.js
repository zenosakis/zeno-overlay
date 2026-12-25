'use strict';

const session = require('./session');

function pad(bytes, length) {
  return bytes.concat(new Array(Math.max(0, length - bytes.length)).fill(0));
}

async function exchange(channel, request, accept, timeoutMs = 1500) {
  const device = await session.acquire(channel.path);
  await session.drain(channel.path, device);
  await session.write(channel.path, device, request);

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const frame = await session.read(channel.path, device, Math.min(100, deadline - Date.now()));
    if (!frame.length) continue;
    const result = accept(frame);
    if (result !== null && result !== undefined) return result;
  }
  throw new Error('timeout waiting for battery response');
}

module.exports = { exchange, pad };


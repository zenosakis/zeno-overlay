'use strict';

const HID = require('node-hid');

const sessions = new Map();
const pendingReads = new Set();
const locks = new Map();

function acquire(path) {
  let opening = sessions.get(path);
  if (!opening) {
    opening = HID.HIDAsync.open(path);
    sessions.set(path, opening);
    opening.catch(() => {
      if (sessions.get(path) === opening) sessions.delete(path);
    });
  }
  return opening;
}

async function read(path, device, timeoutMs) {
  try {
    const frame = Array.from(await device.read(timeoutMs));
    if (frame.length === 0) pendingReads.add(path);
    else pendingReads.delete(path);
    return frame;
  } catch (error) {
    pendingReads.delete(path);
    sessions.delete(path);
    device.close().catch(() => {});
    throw error;
  }
}

async function drain(path, device) {
  const frames = [];
  while (frames.length < 64) {
    const frame = await read(path, device, 0);
    if (!frame.length) break;
    frames.push(frame);
  }
  return frames;
}

async function write(path, device, bytes) {
  try {
    await device.write(bytes);
  } catch (error) {
    sessions.delete(path);
    if (!pendingReads.has(path)) device.close().catch(() => {});
    throw error;
  }
}

function serialize(key, operation) {
  const run = (locks.get(key) || Promise.resolve()).then(operation, operation);
  const tail = run.catch(() => {});
  locks.set(key, tail);
  tail.then(() => {
    if (locks.get(key) === tail) locks.delete(key);
  });
  return run;
}

module.exports = { acquire, read, drain, write, serialize };


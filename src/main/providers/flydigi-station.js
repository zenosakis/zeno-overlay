'use strict';

// Flydigi Space Station 4 keeps a background service that knows the battery in X mode, too.
// It serves one client at a time, so connect only for the moment of reading. Only the device list is requested.
const net = require('node:net');

const PIPE = '\\\\.\\pipe\\fcs.sock';
const HEADER = Buffer.from('FDG_PROTOCOL\n');
const LIST_DEVICES = 4097;
const REQUEST = Buffer.concat([HEADER, Buffer.from([5, 0, 0, 0, 0x08, 0x81, 0x20, 0x1a, 0x00])]);
const MAX_LENGTH = 1 << 20;

function readVarint(buffer, at) {
  let value = 0;
  for (let scale = 1, i = at; i < buffer.length && i < at + 10; i += 1, scale *= 128) {
    value += (buffer[i] & 0x7f) * scale;
    if (buffer[i] < 0x80) return [value, i + 1];
  }
  throw new Error('bad varint from Space Station');
}

// Protobuf message -> { fieldNumber: [values] }
function readFields(buffer) {
  const fields = {};
  let at = 0;
  while (at < buffer.length) {
    let tag;
    let value;
    [tag, at] = readVarint(buffer, at);
    const type = tag & 7;
    if (type === 0) {
      [value, at] = readVarint(buffer, at);
    } else {
      let size = { 1: 8, 5: 4 }[type];
      if (type === 2) [size, at] = readVarint(buffer, at);
      if (size === undefined || at + size > buffer.length) throw new Error('bad message from Space Station');
      value = buffer.subarray(at, at += size);
    }
    (fields[tag >>> 3] ||= []).push(value);
  }
  return fields;
}

// Returns null when the message is not the device list.
function parseDevices(message) {
  const result = readFields(message);
  if (result[1]?.[0] !== LIST_DEVICES) return null;
  if (result[3]?.[0]) throw new Error(`Space Station error ${result[3][0]}`);
  return (result[5] || []).flatMap((list) => readFields(list)[1] || []).map((entry) => {
    const device = readFields(entry);
    const number = (field) => device[field]?.[0] ?? 0;
    return {
      category: number(2), connection: number(3), type: number(5), connected: number(8) === 1, battery: number(9)
    };
  });
}

function request(path, timeoutMs) {
  return new Promise((resolve, reject) => {
    const socket = net.connect(path);
    let received = Buffer.alloc(0);
    const finish = (settle, value) => {
      clearTimeout(timer);
      socket.destroy();
      settle(value);
    };
    const timer = setTimeout(() => finish(reject, new Error('Space Station did not answer')), timeoutMs);
    socket.on('connect', () => socket.write(REQUEST));
    socket.on('error', (error) => finish(reject, error));
    socket.on('close', () => finish(reject, new Error('Space Station closed the connection')));
    socket.on('data', (chunk) => {
      received = Buffer.concat([received, chunk]);
      try {
        const start = HEADER.length + 4;
        while (received.length >= start) {
          const length = received.readInt32LE(HEADER.length);
          if (!received.subarray(0, HEADER.length).equals(HEADER) || length < 0 || length > MAX_LENGTH) {
            throw new Error('unknown Space Station frame');
          }
          if (received.length < start + length) return;
          const devices = parseDevices(received.subarray(start, start + length));
          if (devices) return finish(resolve, devices);
          received = received.subarray(start + length);
        }
      } catch (error) {
        finish(reject, error);
      }
    });
  });
}

// The service reopens its pipe a moment after the previous client leaves, so a missing pipe gets one more try.
async function readStation(path = PIPE, timeoutMs = 1000) {
  try {
    return await request(path, timeoutMs);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    await new Promise((resolve) => setTimeout(resolve, 300));
    return request(path, timeoutMs);
  }
}

module.exports = { readStation, parseDevices };

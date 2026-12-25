'use strict';

const HID = require('node-hid');
const { exchange, pad } = require('../hid/exchange');

const SONY = 0x054c;
const INZONE_BUDS = 0x0ec2;
const REPORT_ID = 0x02;
const FIRST_TRANSACTION_ID = 0x4000;
const REQUEST_HEAD = [REPORT_ID, 0x0c, 0x01, 0x00, 0xfc, 0x08, 0x96, 0xc3, 0x41, 0x04, 0x01];
let nextTransactionId = FIRST_TRANSACTION_ID;

function checksum(bytes) {
  return bytes.reduce((sum, byte) => sum + byte, 0) & 0xff;
}

function makeRequest(transactionId) {
  const body = [...REQUEST_HEAD, transactionId & 0xff, transactionId >> 8];
  return pad([...body, checksum(body.slice(6))], 64);
}

function parseReply(frame, transactionId) {
  if (frame.length < 20 || frame[0] !== REPORT_ID) return null;
  if (frame[9] !== 0x04 || frame[10] !== 0x10) return null;
  if (frame[11] !== (transactionId & 0xff) || frame[12] !== (transactionId >> 8)) return null;
  if (frame[19] !== checksum(frame.slice(5, 19))) return null;
  const level = (value) => (value <= 100 ? value : null);
  return { left: level(frame[14]), right: level(frame[16]), case: level(frame[18]) };
}

function findChannel() {
  const device = HID.devices().find((candidate) =>
    candidate.vendorId === SONY &&
    candidate.productId === INZONE_BUDS &&
    candidate.usagePage === 0xff04 &&
    candidate.usage === 0x0001 &&
    candidate.path);
  return device ? { path: device.path } : null;
}

async function readInzone() {
  const channel = findChannel();
  if (!channel) return [];
  try {
    return [await queryInzone(channel)];
  } catch (_) {
    // The dongle belongs to this product, so list it even while the buds are off.
    return [{ id: 'inzone-buds', kind: 'earbuds', name: 'INZONE Buds', level: null, online: false, present: true }];
  }
}

async function queryInzone(channel) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const transactionId = nextTransactionId;
    nextTransactionId = nextTransactionId >= 0xffff ? 1 : nextTransactionId + 1;
    try {
      const parts = await exchange(channel, makeRequest(transactionId),
        (frame) => parseReply(frame, transactionId), 1000);
      const earbuds = [parts.left, parts.right].filter(Number.isFinite);
      if (!earbuds.length) throw new Error('이어버드가 꺼져 있거나 케이스 안에 있습니다.');
      return {
        id: 'inzone-buds',
        kind: 'earbuds',
        name: 'INZONE Buds',
        level: Math.min(...earbuds),
        charging: false,
        parts,
        online: true,
        updatedAt: new Date().toISOString()
      };
    } catch (error) {
      if (!/^timeout/.test(error.message) || attempt === 1) throw error;
    }
  }
  throw new Error('INZONE Buds가 응답하지 않습니다.');
}

module.exports = { readInzone, makeRequest, parseReply };


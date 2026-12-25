'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function updateFolder() {
  return path.join(process.env.LOCALAPPDATA, 'Zeno Overlay Updates');
}

function newer(candidate, installed) {
  const valid = /^\d{1,9}\.\d{1,9}\.\d{1,9}$/;
  if (!valid.test(candidate) || !valid.test(installed)) return false;
  const current = installed.split('.').map(Number);
  for (const [index, value] of candidate.split('.').map(Number).entries()) {
    if (value !== current[index]) return value > current[index];
  }
  return false;
}

async function digest(file) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}

function signedData(version, hash) {
  return Buffer.from(JSON.stringify(['dev.zeno.overlay', version, hash]));
}

async function findUpdate(folder, current, publicKey, stage) {
  const manifest = path.join(folder, 'latest.json');
  if (!fs.existsSync(manifest)) return null;
  const { version, hash, signature } = JSON.parse(await fs.promises.readFile(manifest, 'utf8'));
  if (!newer(version, current)) return null;
  if (!crypto.verify(null, signedData(version, hash), publicKey, Buffer.from(signature, 'base64'))) {
    throw new Error('업데이트 서명을 확인할 수 없습니다.');
  }
  const file = path.join(folder, 'latest.exe');
  if (stage) await fs.promises.copyFile(file, stage);
  if (await digest(stage || file) !== hash) throw new Error('업데이트 파일이 손상되었습니다.');
  return { version, file: stage || file };
}

module.exports = { updateFolder, digest, signedData, findUpdate };

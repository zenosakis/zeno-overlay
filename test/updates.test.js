'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { digest, signedData, findUpdate } = require('../src/main/updates');

test('only newer signed installer bytes are eligible for local update', async context => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'zeno-update-test-'));
  context.after(() => fs.rmSync(folder, { recursive: true, force: true }));
  const file = path.join(folder, 'latest.exe');
  const stage = path.join(folder, 'stage.exe');
  const manifest = path.join(folder, 'latest.json');
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const check = current => findUpdate(folder, current, publicKey, stage);
  assert.equal(await check('0.1.9'), null);
  fs.writeFileSync(file, 'test installer');
  const version = '0.1.13';
  const hash = await digest(file);
  const signature = crypto.sign(null, signedData(version, hash), privateKey).toString('base64');
  fs.writeFileSync(manifest, JSON.stringify({ version, hash, signature }));
  assert.equal(await check(version), null);
  assert.equal(await check('0.2.0'), null);
  assert.deepEqual(await check('0.1.9'), { version, file: stage });
  assert.equal(await digest(stage), hash);
  fs.writeFileSync(file, 'changed');
  await assert.rejects(check('0.1.12'), /손상/);
  fs.writeFileSync(manifest, JSON.stringify({ version: '9.9.9', hash, signature }));
  await assert.rejects(check('0.1.12'), /서명/);
});

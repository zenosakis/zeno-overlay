'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { version } = require('./package.json');
const { updateFolder, digest, signedData, findUpdate } = require('./src/main/updates');

async function release() {
  const folder = updateFolder();
  const key = path.join(folder, 'signing-key.pem');
  const publicFile = path.join(__dirname, 'out', 'update-public.pem');
  if (process.argv[2] === 'prepare') {
    fs.mkdirSync(folder, { recursive: true });
    fs.mkdirSync(path.dirname(publicFile), { recursive: true });
    if (!fs.existsSync(key)) {
      const { privateKey } = crypto.generateKeyPairSync('ed25519');
      fs.writeFileSync(key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 });
    }
    const publicKey = crypto.createPublicKey(fs.readFileSync(key));
    fs.writeFileSync(publicFile, publicKey.export({ type: 'spki', format: 'pem' }));
    return;
  }
  if (process.argv[2] !== 'publish') throw new Error('Expected prepare or publish');
  const installer = path.join(__dirname, 'dist', 'Zeno Overlay Setup ' + version + '.exe');
  const hash = await digest(installer);
  const signature = crypto.sign(null, signedData(version, hash), fs.readFileSync(key)).toString('base64');
  const file = path.join(folder, 'latest.exe');
  const manifest = path.join(folder, 'latest.json');
  fs.copyFileSync(installer, file + '.tmp');
  fs.renameSync(file + '.tmp', file);
  fs.writeFileSync(manifest + '.tmp', JSON.stringify({ version, hash, signature }));
  fs.renameSync(manifest + '.tmp', manifest);
  const result = await findUpdate(folder, '0.0.0', fs.readFileSync(publicFile));
  console.log('Verified local release:', result.version);
}

release().catch(error => { console.error(error.message); process.exitCode = 1; });

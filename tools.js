'use strict';

// Downloads the pinned HeadsetControl build and its license into vendor/.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const VERSION = '4.4.0';
const COMMIT = '34831c9a8fe8bc05116f62025865802deeb128d1';
const files = [
  ['headsetcontrol.exe', `https://github.com/Sapd/HeadsetControl/releases/download/${VERSION}/headsetcontrol-windows-x86_64.exe`,
    '7655c4f43206a7e53891e86134d5f5b54009c00ec98fd6d6d7095ed218399c96'],
  ['headsetcontrol-LICENSE.txt', `https://raw.githubusercontent.com/Sapd/HeadsetControl/${COMMIT}/license`,
    'f01e72be1ec09516d50f7b728338ee92cfb3cc36d6efa477cb2fbcbd040d70c5']
];
const folder = path.join(__dirname, 'vendor');
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex');

async function main() {
  fs.mkdirSync(folder, { recursive: true });
  for (const [name, url, hash] of files) {
    const file = path.join(folder, name);
    if (fs.existsSync(file) && sha256(fs.readFileSync(file)) === hash) continue;
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    const data = Buffer.from(await response.arrayBuffer());
    if (sha256(data) !== hash) throw new Error(`${name}: checksum mismatch`);
    fs.writeFileSync(file, data);
    console.log('Downloaded', name);
  }
}

main().catch((error) => { console.error(error.message); process.exitCode = 1; });

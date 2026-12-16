import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
const data = JSON.parse(readFileSync(new URL('./logo-assets.b64.json', import.meta.url), 'utf8'));
for (const [path, b64] of Object.entries(data)) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, Buffer.from(b64, 'base64'));
}
console.log(`Decoded ${Object.keys(data).length} logo assets`);

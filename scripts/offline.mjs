import { fileURLToPath } from 'node:url';
import { relative, join, sep } from 'node:path';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';

const root = new URL('../dist/', import.meta.url);
const paths = readdirSync(root, { recursive: true, withFileTypes: true })
  .filter((entry) => entry.isFile() && entry.name !== 'sw.js')
  .map((entry) => relative(fileURLToPath(root), join(entry.parentPath, entry.name)).split(sep).join('/'))
  .sort();
const hash = createHash('sha256');
for (const path of paths) hash.update(path).update(readFileSync(new URL(path, root)));
const source = readFileSync(new URL('worker.js', import.meta.url), 'utf8');
const revision = hash.update(source).digest('hex');
writeFileSync(new URL('sw.js', root), `const revision = '${revision}', files = ${JSON.stringify(paths)};\n` + source);

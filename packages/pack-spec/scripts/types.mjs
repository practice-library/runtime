// Writes generated/<name>.d.ts from schema/<name>.schema.json for every schema in the folder, with
// json-schema-to-typescript (exact-pinned in package.json); with --check writes nothing and exits 1 when a
// file is missing or differs, or when generated/ holds a .d.ts no schema produces.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { compile } from 'json-schema-to-typescript';

const root = fileURLToPath(new URL('..', import.meta.url));
const schemaDir = join(root, 'schema');
const outDir = join(root, 'generated');
const SUFFIX = '.schema.json';
const check = process.argv.slice(2).includes('--check');
const unknown = process.argv.slice(2).filter((a) => a !== '--check');
if (unknown.length > 0) {
  console.error('usage: types [--check]');
  process.exit(2);
}

const names = readdirSync(schemaDir).filter((f) => f.endsWith(SUFFIX)).map((f) => f.slice(0, -SUFFIX.length)).sort();
const want = new Map();
for (const name of names) {
  const schema = JSON.parse(readFileSync(join(schemaDir, `${name}${SUFFIX}`), 'utf8'));
  want.set(`${name}.d.ts`, await compile(schema, name, {
    bannerComment: `/* Generated from schema/${name}${SUFFIX} by scripts/types.mjs; do not edit. */`,
    style: { singleQuote: true },
  }));
}
const have = existsSync(outDir) ? readdirSync(outDir).filter((f) => f.endsWith('.d.ts')) : [];
const stale = [...want].filter(([f, text]) => !have.includes(f) || readFileSync(join(outDir, f), 'utf8') !== text).map(([f]) => f);
const extra = have.filter((f) => !want.has(f));

if (check) {
  for (const f of [...stale, ...extra]) console.error(`generated/${f}: missing, differs from the schema or has no schema`);
  process.exit(stale.length + extra.length > 0 ? 1 : 0);
}
mkdirSync(outDir, { recursive: true });
for (const [f, text] of want) writeFileSync(join(outDir, f), text);
console.log(`wrote ${want.size} file(s) into generated/`);

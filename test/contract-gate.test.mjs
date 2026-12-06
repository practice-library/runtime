// The contract gate of easyly-runtime (G-a and G-b of the library plan; criteria L2-R1 to L2-R4 of
// the L2 acceptance paper, version 4). Run by `node --test "test/*.test.mjs"` in pr.yml.
// Dependencies: node:test, node:crypto, node:fs, node:child_process and typescript only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readdirSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const PACKAGES = ['error-capture', 'telemetry', 'lane-registry', 'send-attempts', 'role-gate', 'pack-spec', 'redaction'];
// A package written new here, not carved from the shell: its manifest holds package, version, files ({path, sha256}) and
// exports only, and its files are held to their sha256 alone (there is no shell blob to equal).
const WRITTEN_NEW = ['lane-registry', 'send-attempts', 'role-gate', 'pack-spec', 'redaction'];
const KEYS_NEW = ['package', 'version', 'files', 'exports'];
const VERSION = '0.1.0';
const MANIFEST_OF = (name) => `packages/${name}/contract/${VERSION}/manifest.json`;

// L2-R2: the three values every manifest carries, held here as constants.
const SOURCE_REPOSITORY = 'ThePandoraBox/easyly-shell';
const PLAN = '~/orca/w/decisions/cto-library-extraction-plan-2026-11-21-v4.md';
const PLAN_SHA256 = 'f5534e8657b31c43d1db1ed195cc51c00858beddd5900ed2c984d37913973a2a';

const KEYS = ['package', 'version', 'sourceRepository', 'sourceCommit', 'plan', 'planSha256', 'files', 'exports'];
// A file the runtime added: its dist, its tsconfig.build.json, and its renamed package.json. These files are held to their sha256 alone.
const ADDED = /^packages\/[a-z-]+\/(dist\/|tsconfig\.build\.json$|package\.json$)/;

const read = (p) => readFileSync(join(ROOT, p));
const readText = (p) => readFileSync(join(ROOT, p), 'utf8');
const readJson = (p) => JSON.parse(readText(p));
const sha256 = (p) => createHash('sha256').update(read(p)).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8' });
const manifest = (name) => readJson(MANIFEST_OF(name));
const pkgJson = (name) => readJson(`packages/${name}/package.json`);
/** `LC_ALL=C` order: by UTF-16 code unit, which is byte order for the ASCII paths and names here. */
const cSorted = (list) => [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

/** Every file under `dir` (repository-relative), node_modules and .git aside, symlinks not followed. */
function walk(dir) {
  const out = [];
  for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git') continue;
    const p = dir === '.' ? entry.name : `${dir}/${entry.name}`;
    if (entry.isDirectory()) out.push(...walk(p));
    else out.push(p);
  }
  return out;
}

test('L2-R1 files', () => {
  for (const name of PACKAGES) {
    const folder = `packages/${name}`;
    const m = manifest(name);
    const manifestPath = MANIFEST_OF(name);

    const fresh = WRITTEN_NEW.includes(name);
    assert.deepEqual(Object.keys(m), fresh ? KEYS_NEW : KEYS, `${name}: manifest top-level keys`);

    // A tracked symlink (mode 120000) anywhere in the package is refused.
    const staged = git('ls-files', '-s', '--', folder).split('\n').filter(Boolean);
    for (const line of staged) {
      assert.notEqual(line.split(' ')[0], '120000', `${name}: tracked symlink ${line.split('\t')[1]}`);
    }
    // An ignore file of the package's own, tracked or on disk, and a symlink on disk, are refused.
    const onDisk = walk(folder);
    for (const p of [...onDisk, ...staged.map((l) => l.split('\t')[1])]) {
      const base = p.split('/').pop();
      assert.ok(base !== '.gitignore' && base !== '.npmignore', `${name}: ignore file of its own: ${p}`);
    }
    for (const p of onDisk) assert.ok(!lstatSync(join(ROOT, p)).isSymbolicLink(), `${name}: symlink on disk: ${p}`);

    // contract/0.1.0/ holds manifest.json only, on disk and in git.
    const contractDir = `${folder}/contract/${VERSION}`;
    assert.deepEqual(readdirSync(join(ROOT, contractDir)), ['manifest.json'], `${name}: ${contractDir} holds manifest.json only`);
    assert.deepEqual(git('ls-files', '--', contractDir).split('\n').filter(Boolean), [manifestPath],
      `${name}: git tracks manifest.json only under ${contractDir}`);

    // `files`: sorted by path, each entry exactly {path, sha256, shellBlob}, none edited, none null.
    assert.ok(Array.isArray(m.files) && m.files.length > 0, `${name}: files is a non-empty array`);
    const paths = m.files.map((f) => f.path);
    assert.deepEqual(paths, cSorted(paths), `${name}: files is sorted by path`);
    for (const f of m.files) {
      assert.deepEqual(Object.keys(f), fresh || ADDED.test(f.path) ? ['path', 'sha256'] : ['path', 'sha256', 'shellBlob'], `${name}: keys of the entry ${f.path}`);
      assert.ok(typeof f.path === 'string' && f.path.startsWith(`${folder}/`), `${name}: ${f.path} is under ${folder}/`);
      assert.match(String(f.sha256), /^[0-9a-f]{64}$/, `${name}: ${f.path} sha256`);
      if (!fresh && !ADDED.test(f.path)) assert.match(String(f.shellBlob), /^[0-9a-f]{40}$/, `${name}: ${f.path} shellBlob`);
    }

    // The tracked files, the manifest aside, equal the manifest's list; each is the shell's file.
    const tracked = cSorted(git('ls-files', '--', folder).split('\n').filter(Boolean).filter((p) => p !== manifestPath));
    assert.deepEqual(tracked, paths, `${name}: tracked files differ from the manifest's files`);
    for (const f of m.files) {
      assert.ok(existsSync(join(ROOT, f.path)), `${name}: ${f.path} is listed but missing`);
      assert.equal(sha256(f.path), f.sha256, `${name}: sha256 of ${f.path}`);
      if (!fresh && !ADDED.test(f.path)) assert.equal(git('hash-object', '--', f.path).trim(), f.shellBlob, `${name}: ${f.path} is not the shell's blob`);
    }

  }
});

test('L2-R2 header', () => {
  const commits = new Set();
  for (const name of PACKAGES) {
    const m = manifest(name);
    const p = pkgJson(name);
    assert.equal(m.package, p.name, `${name}: package is the package.json name`);
    assert.equal(m.version, VERSION, `${name}: version is ${VERSION}, the folder contract/${VERSION}/`);
    if (WRITTEN_NEW.includes(name)) continue;
    assert.equal(m.sourceRepository, SOURCE_REPOSITORY, `${name}: sourceRepository`);
    assert.match(String(m.sourceCommit), /^[0-9a-f]{40}$/, `${name}: sourceCommit is 40 lower-case hex`);
    assert.equal(m.plan, PLAN, `${name}: plan`);
    assert.equal(m.planSha256, PLAN_SHA256, `${name}: planSha256`);
    commits.add(m.sourceCommit);
  }
  assert.equal(commits.size, 1, 'sourceCommit is the same in both manifests');
});

/** {values, types} exported by one module, each in `LC_ALL=C` order, by the TypeScript checker. */
function exportsOf(file) {
  const program = ts.createProgram([file], {
    noEmit: true,
    skipLibCheck: true,
    types: [],
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    allowJs: true,
  });
  // A module the entry reaches that does not resolve, is not a module, lacks a re-exported name or has no
  // types would drop names from the list silently, so it is refused (TS2307, TS2792, TS2306, TS2305, TS7016).
  const REFUSED = new Set([2307, 2792, 2306, 2305, 7016]);
  for (const d of ts.getPreEmitDiagnostics(program)) {
    assert.ok(!REFUSED.has(d.code), `${file}: TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`);
  }
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  assert.ok(source, `cannot open ${file}`);
  const moduleSymbol = checker.getSymbolAtLocation(source);
  assert.ok(moduleSymbol, `${file} is not a module`);
  const values = [];
  const types = [];
  for (const sym of checker.getExportsOfModule(moduleSymbol)) {
    const target = sym.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym) : sym;
    (target.flags & ts.SymbolFlags.Value ? values : types).push(sym.getName());
  }
  return { values: cSorted(values), types: cSorted(types) };
}

test('L2-R3 exports', () => {
  for (const name of PACKAGES) {
    const map = pkgJson(name).exports;
    const listed = manifest(name).exports;
    assert.deepEqual(Object.keys(listed), cSorted(Object.keys(map)), `${name}: entry points`);
    for (const [entry, target] of Object.entries(map)) {
      assert.equal(typeof target, 'string', `${name} ${entry}: the entry is a file path`);
      assert.deepEqual(Object.keys(listed[entry]), ['values', 'types'], `${name} ${entry}: keys`);
      const got = exportsOf(join(ROOT, 'packages', name, target.replace(/\.js$/, '.d.ts')));
      assert.deepEqual(listed[entry].values, got.values, `${name} ${entry}: values`);
      assert.deepEqual(listed[entry].types, got.types, `${name} ${entry}: types`);
    }
  }
});

// L2-R4: the five specifier forms of the paper (`from "x"` covers both `import … from` and `export … from`),
// and also `require("x")` and a template-literal `import(`x`)` (its fixed text up to the first `${`).
const SCANNED = /(\.(ts|mts|cts|tsx|mjs|cjs|js|jsx)|(^|\/)tsconfig[^/]*\.json)$/;
const FORMS = [
  /\bfrom\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*['"]([^'"\n]+)['"]/g,
  /\bimport\s*\(\s*`([^`$\n]+)/g,
  /\brequire\s*\(\s*['"]([^'"\n]+)['"]/g,
  /"extends"\s*:\s*"([^"\n]+)"/g,
];
// A triple-slash reference is a comment to the parser, so it is read before the comments are stripped.
const REFERENCE = /^\s*\/\/\/\s*<reference\s+path\s*=\s*['"]([^'"]+)['"]/gm;
const EXTENDS_ARRAY = /"extends"\s*:\s*\[([^\]]*)\]/g;
// The scope of the packages' own names, read from a package.json name: no package imports it from outside.
const OWN_SCOPE = `${pkgJson(PACKAGES[0]).name.split('/')[0]}/`;
const EXTENSIONS = ['.ts', '.mts', '.d.ts', '.mjs', '.js', '.json'];

/** The git-tracked file a relative specifier names, as TypeScript and Node look it up, or null when there is none. */
function resolveFile(abs, tracked) {
  const candidates = [abs, abs.replace(/\.js$/, '.ts'), abs.replace(/\.mjs$/, '.mts'),
    ...EXTENSIONS.map((e) => abs + e), ...EXTENSIONS.map((e) => join(abs, `index${e}`))];
  return candidates.find((c) => tracked.has(relative(ROOT, c).split(sep).join('/'))) ?? null;
}

/** `text` with its comments replaced by a space (TypeScript's scanner tells comments from strings). */
function stripComments(text, file) {
  const kind = /\.json$/.test(file) ? ts.ScriptKind.JSON : /\.m?ts$/.test(file) ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.ES2022, true, kind);
  const ranges = new Map();
  const add = (pos, end) => { ranges.set(pos, end); };
  const visit = (node) => {
    ts.forEachLeadingCommentRange(text, node.pos, add);
    ts.forEachTrailingCommentRange(text, node.end, add);
    for (const child of node.getChildren(source)) visit(child);
  };
  visit(source);
  let out = '';
  let at = 0;
  for (const [pos, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    if (pos < at) continue;
    out += `${text.slice(at, pos)} `;
    at = end;
  }
  return out + text.slice(at);
}

/** Every specifier of the five forms in `text` (comments stripped). */
function specifiers(text, file) {
  const code = stripComments(text, file);
  const out = [...text.matchAll(REFERENCE)].map((match) => match[1]);
  for (const re of FORMS) for (const match of code.matchAll(re)) out.push(match[1]);
  for (const list of code.matchAll(EXTENDS_ARRAY)) for (const match of list[1].matchAll(/"([^"]+)"/g)) out.push(match[1]);
  return out;
}

test('L2-R4 no outside import', () => {
  const files = walk('.').filter((p) => SCANNED.test(p));
  assert.ok(files.some((p) => p.startsWith('packages/')), 'nothing scanned under packages/');
  const tracked = new Set(git('ls-files').split('\n').filter(Boolean));
  for (const p of files) {
    for (const spec of specifiers(readText(p), p)) {
      if (/^(\.{1,2}(\/|$)|\/|file:)/.test(spec)) {
        const path = spec.startsWith('file:') ? fileURLToPath(spec) : spec;
        const target = resolve(ROOT, dirname(p), path);
        const rel = relative(ROOT, target);
        assert.ok(rel !== '' && rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel),
          `${p}: ${spec} resolves outside the repository`);
        // It must also name a file git tracks here: inside the root by its text but naming nothing (the specifier
        // `../../../x` from packages/<name>/src lands on the root itself), or naming an installed or untracked
        // file (node_modules), is no import of the repository's own.
        assert.ok(!rel.split(sep).includes('node_modules'), `${p}: ${spec} reaches into node_modules`);
        assert.ok(resolveFile(target, tracked), `${p}: ${spec} names no tracked file of the repository`);
      } else if (p.startsWith('packages/') && spec.startsWith(OWN_SCOPE)) assert.fail(`${p}: ${spec} is an outside import`);
    }
  }
});

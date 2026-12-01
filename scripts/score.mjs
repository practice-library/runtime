// The score script: one line per item, each with a stable id, then one summary line.
//
//   node scripts/score.mjs [root] [package-dir...]
//
// root is the checkout to score (default: the current directory). package-dir is a package folder relative to root;
// with none given, every packages/<dir> that holds a package.json is scored. The script holds no repository name, so
// another library can copy it as it is.
//
// Ids are <group>.<item>[.<package>]: hyg (hygiene and OpenSSF Scorecard items readable from files), fac (Factory
// readiness items readable from files), types (publint and Are the Types Wrong, run on a local pack), ext (items that
// cannot be read from files). Each line ends in one of: pass, fail, cannot analyse, not measured, with a reason after
// a colon on all but pass. An item that could not be measured is never a pass.
//
// Exit: 1 when any item is fail; 2 when none fails but one is cannot analyse; 0 when every measurable item passes;
// 3 on bad arguments. not measured never changes the exit; the summary line counts it.
//
// Nothing here reads the network: files are read from disk, the package is packed into a temporary folder, and the
// two analysers (publint, attw) run on that pack.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import cp from 'node:child_process';
import { fileURLToPath } from 'node:url';

const USAGE = 'usage: node scripts/score.mjs [root] [package-dir...]';
const here = path.dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const root = path.resolve(args[0] === undefined ? '.' : args[0]);
const isDir = (p) => {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const bad = (why) => {
  console.error(why);
  console.error(USAGE);
  process.exit(3);
};
if (!isDir(root)) bad('not a directory: the root argument');

const defaultList = () => {
  const dir = path.join(root, 'packages');
  if (!isDir(dir)) return [];
  return fs
    .readdirSync(dir)
    .sort()
    .filter((n) => fs.existsSync(path.join(dir, n, 'package.json')))
    .map((n) => `packages/${n}`);
};
const given = args.slice(1).map((p) => p.replace(/\/+$/, ''));
const packages = [...new Set(given.length ? given : defaultList())];
const names = packages.map((p) => path.basename(p));
if (!packages.length) bad('no package folders to score');
if (new Set(names).size !== names.length) bad('two package folders share one name');
const manifests = packages.map((p) => {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, p, 'package.json'), 'utf8'));
  } catch {
    return bad('a package folder has no readable package.json');
  }
});

const lines = [];
const put = (id, status, detail) => lines.push({ id, status, detail });
const flag = (id, ok, why) => (ok ? put(id, 'pass') : put(id, 'fail', why));
const has = (...files) => files.some((f) => fs.existsSync(path.join(root, f)));
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

// ---- hyg: files, from the file list of the Scorecard and the hygiene rubric -------------------------------------
flag('hyg.readme', has('README.md'), 'README.md not found');
flag('hyg.agents-md', has('AGENTS.md'), 'AGENTS.md not found');
flag('hyg.security-md', has('SECURITY.md', '.github/SECURITY.md'), 'SECURITY.md not found');
flag('hyg.codeowners', has('CODEOWNERS', '.github/CODEOWNERS', 'docs/CODEOWNERS'), 'CODEOWNERS not found');
flag('hyg.changelog', has('CHANGELOG.md'), 'CHANGELOG.md not found');
flag(
  'hyg.pr-template',
  has('.github/PULL_REQUEST_TEMPLATE.md', 'PULL_REQUEST_TEMPLATE.md', 'docs/PULL_REQUEST_TEMPLATE.md'),
  'pull request template not found',
);
const itDir = path.join(root, '.github', 'ISSUE_TEMPLATE');
flag('hyg.issue-templates', fs.existsSync(itDir) && isDir(itDir) && fs.readdirSync(itDir).length > 0, 'no issue templates');
flag(
  'hyg.dependency-update',
  has('.github/dependabot.yml', '.github/dependabot.yaml', 'renovate.json', '.github/renovate.json'),
  'no dependency-update config',
);
flag('hyg.lockfile', has('pnpm-lock.yaml', 'package-lock.json', 'yarn.lock', 'bun.lockb'), 'no lockfile');
if (has('LICENSE', 'LICENSE.md', 'LICENSE.txt')) put('hyg.license', 'pass');
else put('hyg.license', 'not measured', 'no licence file; the licence is the owner\'s decision');

// ---- hyg: workflow files ------------------------------------------------------------------------------------------
const flowDir = path.join(root, '.github', 'workflows');
const flows = isDir(flowDir)
  ? fs
      .readdirSync(flowDir)
      .sort()
      .filter((n) => /\.ya?ml$/.test(n))
      .map((n) => fs.readFileSync(path.join(flowDir, n), 'utf8').split('\n').map((l) => l.replace(/(^|\s)#.*$/, '')))
  : [];
const indentOf = (l) => l.length - l.trimStart().length;

// The token is read-only when every workflow sets permissions at the top level and no permissions block says write.
const writes = (text) => {
  for (let i = 0; i < text.length; i++) {
    const m = text[i].match(/^(\s*)permissions:\s*(.*)$/);
    if (!m) continue;
    if (/\bwrite\b/.test(m[2])) return true;
    for (let j = i + 1; j < text.length && (text[j].trim() === '' || indentOf(text[j]) > m[1].length); j++) {
      if (/:\s*write\b/.test(text[j])) return true;
    }
  }
  return false;
};
if (!flows.length) {
  put('hyg.token-permissions', 'not measured', 'no workflow files');
  put('hyg.actions-pinned', 'not measured', 'no workflow files');
} else {
  const topLevel = flows.every((t) => t.some((l) => /^permissions:/.test(l)));
  flag('hyg.token-permissions', topLevel && !flows.some(writes), 'a workflow lacks top-level permissions or grants write');
  // An action is pinned when its reference ends in a full 40-hex commit id; a local path or docker:// reference is exempt.
  const uses = flows.flat().map((l) => l.match(/^\s*(?:-\s+)?uses:\s*(\S+)/)).filter(Boolean).map((m) => m[1].replace(/['"]/g, ''));
  const unpinned = uses.filter((u) => !(u.startsWith('./') || u.startsWith('docker://') || /@[0-9a-f]{40}$/.test(u)));
  flag('hyg.actions-pinned', unpinned.length === 0, `${unpinned.length} action(s) not pinned by commit id`);
}

// ---- hyg: no binary artifacts (extension or magic number) --------------------------------------------------------
const EXT = /\.(exe|dll|so|dylib|jar|class|wasm|bin|o|a|pyc)$/i;
const MAGIC = ['7f454c46', '4d5a', 'cafebabe', 'feedface', 'feedfacf', 'cffaedfe'];
const bins = [];
const walk = (dir) => {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true }).sort((x, y) => (x.name < y.name ? -1 : 1))) {
    const rel = dir ? `${dir}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (e.name !== '.git' && e.name !== 'node_modules') walk(rel);
    } else if (e.isFile()) {
      let head = '';
      try {
        const fd = fs.openSync(path.join(root, rel), 'r');
        try {
          const buf = Buffer.alloc(4);
          head = buf.subarray(0, fs.readSync(fd, buf, 0, 4, 0)).toString('hex');
        } finally {
          fs.closeSync(fd);
        }
      } catch {
        head = '';
      }
      if (EXT.test(e.name) || MAGIC.some((m) => head.startsWith(m))) bins.push(rel);
    }
  }
};
walk('');
flag('hyg.no-binaries', bins.length === 0, bins.join(' '));

// ---- fac: pre-commit, then per package lint, format, type check, test, coverage ----------------------------------
flag('fac.pre-commit', has('.pre-commit-config.yaml', '.husky/pre-commit', 'lefthook.yml'), 'no pre-commit config');
const STUBS = ['', 'true', 'exit 0', ':'];
const stub = (v) => STUBS.includes(v.trim()) || /^echo(\s|$)/.test(v.trim());
const srcOnly = (v) =>
  typeof v === 'string' ? /\.[cm]?tsx?$/.test(v) && !/\.d\.[cm]?ts$/.test(v) : Boolean(v) && typeof v === 'object' && Object.values(v).some(srcOnly);

// ---- types: publint and attw run on a local pack, with the tools found from this script's own install -------------
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'score-'));
const findDep = (name) => {
  for (let dir = here; ; dir = path.dirname(dir)) {
    const file = path.join(dir, 'node_modules', name, 'package.json');
    if (fs.existsSync(file)) return { dir: path.dirname(file), json: JSON.parse(fs.readFileSync(file, 'utf8')) };
    if (dir === path.dirname(dir)) return null;
  }
};
const pack = (pkgDir, at) => {
  fs.mkdirSync(at);
  try {
    const out = cp.execFileSync('npm', ['pack', '--ignore-scripts', '--json', '--pack-destination', at], {
      cwd: pkgDir,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return path.join(at, JSON.parse(out)[0].filename);
  } catch {
    return null;
  }
};

try {
  const attwDep = findDep('@arethetypeswrong/cli');
  const publint = await import('publint').then((m) => m.publint, () => null);
  const attwRel = attwDep && (typeof attwDep.json.bin === 'string' ? attwDep.json.bin : (attwDep.json.bin || {}).attw);
  const attwBin = attwRel ? path.join(attwDep.dir, attwRel) : null;

  for (const [at, p] of packages.entries()) {
    const n = names[at];
    const pkgDir = path.join(root, p);
    const pj = manifests[at];
    const s = pj.scripts || {};
    const str = (v) => typeof v === 'string';

    flag('fac.lint.' + n, str(s.lint) && !stub(s.lint), 'no lint script, or a stub');
    flag('fac.format.' + n, ['format', 'format:check', 'fmt'].some((k) => str(s[k])), 'no format script');
    flag(
      'fac.typecheck.' + n,
      str(s.typecheck) || str(s['check-types']) || Object.values(s).some((v) => str(v) && /\btsc\b/.test(v)),
      'no type-check script',
    );
    flag('fac.test.' + n, Boolean(s.test), 'no test script');
    flag('fac.coverage.' + n, str(s['test:coverage']) || str(s.coverage), 'no coverage script');

    const tarball = pack(pkgDir, path.join(scratch, String(at)));
    if (!publint) put('types.publint.' + n, 'cannot analyse', 'publint is not installed');
    else if (!tarball) put('types.publint.' + n, 'cannot analyse', 'the package could not be packed');
    else {
      try {
        const buf = fs.readFileSync(tarball);
        const { messages } = await publint({ level: 'suggestion', pack: { tarball: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) } });
        const count = (t) => messages.filter((m) => m.type === t).length;
        const codes = [...new Set(messages.map((m) => m.code))].sort().join(',');
        const tally = `errors=${count('error')} warnings=${count('warning')} suggestions=${count('suggestion')} codes=${codes}`;
        if (messages.length === 0) put('types.publint.' + n, 'pass');
        else put('types.publint.' + n, 'fail', tally);
      } catch {
        put('types.publint.' + n, 'cannot analyse', 'publint could not read the pack');
      }
    }

    if (srcOnly(pj.exports) || srcOnly(pj.main) || srcOnly(pj.types)) {
      put('types.attw.' + n, 'cannot analyse', 'exports point at source files, no built types');
    } else if (!attwBin) put('types.attw.' + n, 'cannot analyse', 'attw is not installed');
    else if (!tarball) put('types.attw.' + n, 'cannot analyse', 'the package could not be packed');
    else {
      // esm-only: every package here is an ES module, so the node10 and node16-from-CJS resolutions are ignored.
      const a = cp.spawnSync(process.execPath, [attwBin, tarball, '--profile', 'esm-only', '--no-definitely-typed', '--quiet'], {
        cwd: scratch,
        stdio: 'ignore',
      });
      // attw exits 0 with no problems and 1 with problems; any other end (no start, a signal, a crash) is no analysis.
      const verdict = { 0: ['pass'], 1: ['fail', 'problems found under the esm-only profile'] }[a.status] || ['cannot analyse', 'attw did not complete'];
      put('types.attw.' + n, ...verdict);
    }
  }
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}

// ---- ext: items the files cannot show; never a pass ------------------------------------------------------------
put('ext.branch-protection', 'not measured', 'needs the hosting service API (no network)');
put('ext.hosted-ci', 'not measured', 'needs the hosting service API (no network)');
put('ext.provenance', 'not measured', 'needs the published artifacts and their attestations (no network)');
put('ext.scorecard', 'not measured', 'needs the Scorecard CLI and the hosting service (no network)');

// ---- output: sorted, one line per item, then the summary --------------------------------------------------------
const text = (l) => `${l.id} ${l.status}${l.status === 'pass' ? '' : `: ${l.detail}`}`;
const sorted = lines.map(text).sort();
const count = (status) => lines.filter((l) => l.status === status).length;
const code = count('fail') ? 1 : count('cannot analyse') ? 2 : 0;
console.log(sorted.join('\n'));
console.log(`summary pass=${count('pass')} fail=${count('fail')} cannot-analyse=${count('cannot analyse')} not-measured=${count('not measured')} exit=${code}`);
process.exitCode = code;

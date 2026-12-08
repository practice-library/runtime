// Tests scripts/guard.sh against a temporary git repository: one wrong build per mutation row of the RT10-GUARD-2 paper
// must make its row exit 1, a clean ref must exit 0 on all four rows, and an unknown row name must exit 2.
// Dependencies: node:test, node:assert, node:fs, node:os, node:path, node:child_process and node:url only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const GUARD = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'guard.sh');
const ROWS = ['RS-5d', 'RS-5f', 'RS-5e', 'RS-CRL'];

// The denied term and its escaped spellings are built from parts, so this file does not trip the guard it tests.
const S = '/';
const U = 'Users';
const TERM = `${S}${U}${S}`;
const ESC = '\\u002f';
const BS = '\\';

// One wrong build per row of the paper's mutations table: [tag, row, file, appended line] for a file change,
// or [tag, row, identity fields] for a commit whose message, author or committer holds the term.
const FILE_MUTATIONS = [
  ['o2e', 'RS-5d', 'packages/redaction/leak2.json', `{"x": "${ESC}${U}${ESC}x"}`],
  ['o2m', 'RS-5d', 'packages/redaction/leak2.json', `{"x": "${S}${U}${ESC}x"}`],
  ['o2u', 'RS-5d', 'packages/redaction/leak2.json', `{"x": "${ESC.toUpperCase()}${U.toUpperCase()}${ESC.toUpperCase()}x"}`],
  ['o2h', 'RS-5d', 'packages/redaction/leak2.json', `{"x": "${ESC}${U.toLowerCase()}${S}x"}`],
  ['q1', 'RS-5f', 'packages/redaction/leak3.json', `{"x": "${ESC}${U}${BS}${S}x"}`],
  ['crl1', 'RS-CRL', 'packages/telemetry/src/events.ts', 'const ZZ = /(zzbot|zzspider|zzcrawl)/i;'],
  ['crl2', 'RS-CRL', 'packages/telemetry/dist/acquisition.js', 'const ZZ2 = /zzbot/;'],
];
const COMMIT_MUTATIONS = [
  ['o7', 'RS-5e', { message: `built in ${TERM}x/y` }],
  ['o7s', 'RS-5e', { message: `see ${TERM}x/y` }],
  ['o7a', 'RS-5e', { authorName: `${TERM}x` }],
  ['o7e', 'RS-5e', { authorEmail: `x${TERM}x@example.invalid` }],
  ['o7c', 'RS-5e', { committerName: `${TERM}x` }],
  ['o7m', 'RS-5e', { committerEmail: `x${TERM}x@example.invalid` }],
];

let work;
let repo;

const baseEnv = () => ({
  PATH: process.env.PATH,
  HOME: work,
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_NOSYSTEM: '1',
});

const git = (args, extra = {}) => {
  const r = spawnSync('git', ['-C', repo, ...args], { encoding: 'utf8', env: { ...baseEnv(), ...extra } });
  assert.equal(r.status, 0, `git ${args.join(' ')}: ${r.stderr}`);
  return r.stdout;
};

const ident = (o = {}) => ({
  GIT_AUTHOR_NAME: o.authorName ?? 'contributor',
  GIT_AUTHOR_EMAIL: o.authorEmail ?? 'contributor@users.noreply.github.com',
  GIT_COMMITTER_NAME: o.committerName ?? 'contributor',
  GIT_COMMITTER_EMAIL: o.committerEmail ?? 'contributor@users.noreply.github.com',
});

const put = (file, text) => {
  const p = join(repo, file);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, `${text}\n`);
};

const commit = (message, o) => git(['commit', '-q', '--allow-empty', '-m', message], ident(o));

// Runs guard.sh for one row against the temporary repository at one ref; returns the exit status.
const guard = (row, ref) => {
  const r = spawnSync('sh', [GUARD, row], {
    encoding: 'utf8',
    env: { ...baseEnv(), RTREPO: repo, RTREF: ref },
  });
  return r.status;
};

before(() => {
  work = mkdtempSync(join(tmpdir(), 'guard-test-'));
  repo = join(work, 'repo');
  mkdirSync(repo);
  git(['init', '-q', '-b', 'main']);
  put('packages/redaction/leak2.json', '{"x": "clean"}');
  put('packages/redaction/leak3.json', '{"x": "clean"}');
  put('packages/telemetry/src/events.ts', 'export const E = 1;');
  put('packages/telemetry/dist/acquisition.js', 'export const A = 1;');
  git(['add', '-A']);
  commit('clean build');
  git(['tag', 'clean']);
  for (const [tag, , file, line] of FILE_MUTATIONS) {
    git(['checkout', '-q', '--detach', 'clean']);
    put(file, line);
    git(['add', '-A']);
    commit(`wrong build ${tag}`);
    git(['tag', tag]);
  }
  for (const [tag, , o] of COMMIT_MUTATIONS) {
    git(['checkout', '-q', '--detach', 'clean']);
    commit(o.message ?? `wrong build ${tag}`, o);
    git(['tag', tag]);
  }
  git(['checkout', '-q', 'main']);
});

after(() => rmSync(work, { recursive: true, force: true }));

for (const row of ROWS) {
  test(`${row}: exit 0 on a clean ref`, () => {
    assert.equal(guard(row, 'clean'), 0);
  });
}

for (const [tag, row] of [...FILE_MUTATIONS, ...COMMIT_MUTATIONS]) {
  test(`${row}: exit 1 on wrong build ${tag}`, () => {
    assert.equal(guard(row, tag), 1);
  });
}

test('an unknown row name exits 2', () => {
  assert.equal(guard('RS-NOPE', 'clean'), 2);
});

// Writes the clean fixture the score rows use: a small repository that passes every item the script can measure.
//
//   node test/score-fixture.mjs <dir>
//
// It holds one package, pkg-a, built output only (dist with a type file), and no licence file, so the licence item
// reads not measured.
import fs from 'node:fs';
import path from 'node:path';

const out = process.argv[2];
if (!out) {
  console.error('usage: node test/score-fixture.mjs <dir>');
  process.exit(3);
}

const write = (file, text) => {
  const target = path.join(out, file);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, text);
};

write('README.md', '# fixture\n');
write('AGENTS.md', '# agents\n');
write('SECURITY.md', '# security\n');
write('CHANGELOG.md', '# changelog\n');
write('.github/CODEOWNERS', '* @owner\n');
write('.github/PULL_REQUEST_TEMPLATE.md', 'change\n');
write('.github/ISSUE_TEMPLATE/bug.md', 'bug\n');
write('.github/dependabot.yml', 'version: 2\n');
write(
  '.github/workflows/pr.yml',
  ['name: pr', 'on:', '  pull_request:', 'permissions:', '  contents: read', 'jobs:', '  check:', '    runs-on: ubuntu-latest', '    steps:', `      - uses: actions/checkout@${'a'.repeat(40)}`, ''].join('\n'),
);
write('pnpm-lock.yaml', "lockfileVersion: '9.0'\n");
write('.pre-commit-config.yaml', 'repos: []\n');
write(
  'packages/pkg-a/package.json',
  JSON.stringify(
    {
      name: 'pkg-a',
      version: '1.0.0',
      type: 'module',
      exports: { '.': { types: './dist/index.d.ts', default: './dist/index.js' } },
      files: ['dist'],
      scripts: {
        lint: 'eslint .',
        format: 'prettier --check .',
        typecheck: 'tsc --noEmit',
        test: 'vitest run',
        'test:coverage': 'vitest run --coverage',
      },
    },
    null,
    2,
  ) + '\n',
);
write('packages/pkg-a/dist/index.js', 'export const a = 1;\n');
write('packages/pkg-a/dist/index.d.ts', 'export declare const a = 1;\n');

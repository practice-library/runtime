# AGENTS.md

Guidance for an agent or a person working in @practice-library/runtime: Easyly's run-time libraries, the packages under `packages/`, published to npm under the `@practice-library` scope.

## Layout

- `packages/<name>/dist/index.js` is the package's public surface, built by `pnpm -r run build`; `packages/<name>/contract/<version>/manifest.json` is its contract.
- `test/` holds the contract gate (`contract-gate.test.mjs`) and nothing else.
- `scripts/check.mjs` is the coverage floor check; `coverage-baseline.json` holds each package's floor.
- `.github/workflows/pr.yml` is the pull-request check. The commands below are the ones it runs.

## Commands

Run from the repository root, in this order:

- Install: `pnpm install --frozen-lockfile --ignore-scripts`
- Build: `pnpm -r run build`
- Lint: `pnpm -r run lint`
- Test with coverage: `pnpm -r run test:coverage`
- Coverage floor: `node scripts/check.mjs coverage-baseline.json`
- Contract gate: `node --test "test/*.test.mjs"`

The shared vitest settings are in `vitest.shared.mjs` at the root; each package's `vitest.config.ts` imports it.

## Rules

- Every file of a package is listed in its manifest with a `sha256`. After you change a package file, regenerate that file's `sha256` line in the manifest and nothing else in it. `error-capture` and `telemetry` also carry a `shellBlob` per file (the `git hash-object` of the file); the other four packages carry none and the gate refuses one.
- The gate also refuses a symlink, an ignore file of a package's own, and a manifest key it does not know. Read its failure message before editing it.
- Do not move the `packageManager` pin without agreement.
- A package's `files` list names what is published: `src`, `contract`, and for `pack-spec` also `schema`, which it reads at run time.
- Add no runtime dependency to a package without agreement. Write no secret, address or port in a file; read it from where it lives.
- Comments in `src` name no app that uses the package; say what the code does and why.

## Changes

Open a pull request to `main`. `CHANGELOG.md` lists the tagged releases. Security reports go as `SECURITY.md` says.

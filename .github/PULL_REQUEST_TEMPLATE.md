## What this changes

<!-- One or two sentences: which package or file, and why. -->

## Checks run

- [ ] `pnpm install --frozen-lockfile --ignore-scripts`
- [ ] `pnpm -r run build`
- [ ] `pnpm -r run lint`
- [ ] `pnpm -r run test:coverage`
- [ ] `node scripts/check.mjs coverage-baseline.json`
- [ ] `node --test "test/*.test.mjs"`

## Contract

- [ ] A changed package file has its manifest `sha256` line regenerated (and, in `error-capture` and `telemetry`, its `shellBlob` line), and nothing else in the manifest changed.
- [ ] No runtime dependency, secret, address or port was added.

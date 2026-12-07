# Changelog

Each section is a tag; the date is the tag commit's date.

## Unreleased

- Make the seven packages publish-ready: public access in each package file, a root version of 0.2.0, and the publish workflow loops over packages/* only.

- Rename the workspace root to `@practice-library/runtime` and move all seven packages to the `@practice-library` scope.

- @easyly/error-capture 0.2.0: exports built JavaScript and type files from `dist`, not the source.
- @easyly/lane-registry 0.2.0: exports built JavaScript and type files from `dist`, and the command `easyly-lane-registrations` runs `dist/bin.js` under Node.
- @easyly/pack-spec 0.2.0: exports built JavaScript and type files from `dist`, and the command `easyly-pack` runs `dist/bin.js` under Node.
- @easyly/redaction 0.2.0: exports built JavaScript and type files from `dist`, and ships `redaction-set.json` beside it.
- @easyly/role-gate 0.2.0: exports built JavaScript and type files from `dist`, not the source.
- @easyly/send-attempts 0.2.0: exports built JavaScript and type files from `dist`, not the source.
- @easyly/telemetry 0.2.0: exports built JavaScript and type files from `dist`, not the source.

## v0.5.1 (2026-11-30)

- A file named `packs` is refused through the fault list (pack-spec, PR 12).

## v0.5.0 (2026-11-29)

- `@easyly/pack-spec` 0.1.0: the pack spec's two JSON Schemas, the checks that read a pack's data parts against them, and the generator of the bundle and provenance (PR 8).

## v0.4.0 (2026-11-29)

- `@easyly/role-gate`: `roleRefusal`, whether a role may act (PR 10).

## v0.3.0 (2026-11-29)

- `@easyly/send-attempts` 0.1.0: the TypeScript half of the send-attempt store, `recordOutbound` (PR 3).

## v0.2.0 (2026-11-26)

- `@easyly/lane-registry`: the lane registry's logic as a library, `join` as four fields, its manifest and gate rule (PR 2).

## v0.1.0 (2026-11-22)

- First tag: `@easyly/error-capture` and `@easyly/telemetry` arrive from the shell with their contracts, the contract gate and the library window (PR 1).

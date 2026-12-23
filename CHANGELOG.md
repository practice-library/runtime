# Changelog

Each section is a tag; the date is the tag commit's date.

## Unreleased

- @practice-library/worker-kit 0.2.6: `SignedWebhook.receive` counts the body in bytes, stops reading at `maxBytes` and cancels the stream, and refuses a whole-number `content-length` over `maxBytes` unread.
- The four packages published first at 0.2.4 move to 0.2.5, so each is published once from the publish workflow, which is now the trusted publisher: `@practice-library/ai-runtime`, `@practice-library/chain-ledger`, `@practice-library/rate-limit` and `@practice-library/worker-kit`. Nothing else changes.

- Four packages join the repository at 0.2.4 and are published for the first time: `@practice-library/ai-runtime`, `@practice-library/chain-ledger`, `@practice-library/rate-limit` and `@practice-library/worker-kit`. Their code is unchanged apart from comments, two message texts and one header name: the gateway's missing-configuration error now reads "gateway base URL / API key not set", and `SCRIPT_NONCE_HEADER` is `x-script-nonce`. The seven packages already published stay at 0.2.3.
- The publish workflow skips a package whose name and version the registry already holds, so one run publishes only what is new.
- One failed publish no longer stops the packages after it; the step lists every failure and fails at the end.

- Make the seven packages publish-ready: public access in each package file, a root version of 0.2.0, and the publish workflow loops over packages/* only.

- Rename the workspace root to `@practice-library/runtime` and move all seven packages to the `@practice-library` scope.

- @practice-library/telemetry: `clientKindOf` and `acquisitionOf` take an optional `isCrawler` test and carry no crawler list. With no test, a present user-agent is counted as `human` (before, a built-in list marked some as `bot`); an absent user-agent is still `bot`. A caller that wants the crawler kind passes its own test.

- Two commands were renamed, to `practice-lane-registrations` (@practice-library/lane-registry) and `practice-pack` (@practice-library/pack-spec).

- @practice-library/error-capture 0.2.0: exports built JavaScript and type files from `dist`, not the source.
- @practice-library/lane-registry 0.2.0: exports built JavaScript and type files from `dist`, and the command `practice-lane-registrations` runs `dist/bin.js` under Node.
- @practice-library/pack-spec 0.2.0: exports built JavaScript and type files from `dist`, and the command `practice-pack` runs `dist/bin.js` under Node.
- @practice-library/redaction 0.2.0: exports built JavaScript and type files from `dist`, and ships `redaction-set.json` beside it.
- @practice-library/role-gate 0.2.0: exports built JavaScript and type files from `dist`, not the source.
- @practice-library/send-attempts 0.2.0: exports built JavaScript and type files from `dist`, not the source.
- @practice-library/telemetry 0.2.0: exports built JavaScript and type files from `dist`, not the source.

- Two placeholders hold their names on npm and export nothing: `@practice-library/runtime` 0.2.4 and `@practice-library/engine` 0.0.1. A later version carries real code.

- The two placeholders move to `@practice-library/runtime` 0.2.5 and `@practice-library/engine` 0.0.2, so each is published once from the publish workflow.

## v0.2.2 (2026-12-08)

Version-only release of the seven packages, with no code change; published from the organisation account.

## v0.5.1 (2026-11-30)

- A file named `packs` is refused through the fault list (pack-spec, PR 12).

## v0.5.0 (2026-11-29)

- `@practice-library/pack-spec` 0.1.0: the pack spec's two JSON Schemas, the checks that read a pack's data parts against them, and the generator of the bundle and provenance (PR 8).

## v0.4.0 (2026-11-29)

- `@practice-library/role-gate`: `roleRefusal`, whether a role may act (PR 10).

## v0.3.0 (2026-11-29)

- `@practice-library/send-attempts` 0.1.0: the TypeScript half of the send-attempt store, `recordOutbound` (PR 3).

## v0.2.0 (2026-11-26)

- `@practice-library/lane-registry`: the lane registry's logic as a library, `join` as four fields, its manifest and gate rule (PR 2).

## v0.1.0 (2026-11-22)

- First tag: `@practice-library/error-capture` and `@practice-library/telemetry` arrive from the shell with their contracts, the contract gate and the library window (PR 1).

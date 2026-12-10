# @practice-library/runtime

The run-time libraries, published to npm under the `@practice-library` scope:

- `@practice-library/error-capture`: uncaught server errors recorded where an operator can see them (the fingerprint, the never-throws capture, the recorder probe).
- `@practice-library/telemetry`: Worker telemetry written to Analytics Engine from one declared schema per dataset.
- `@practice-library/lane-registry`: the lane registry's logic, written once for every pack (the registrations composed, the optional `join`, the row at a menu number, the registered-row grant test, and the command that writes or checks the generated file).
- `@practice-library/pack-spec`: the pack spec's two JSON Schemas, the checks that read a pack's data parts against them, and the generator of the pack's bundle and provenance.
- `@practice-library/role-gate`: whether a role may act, from a pack's roles file (`roleRefusal`).
- `@practice-library/send-attempts`: the store binding for one outbound send attempt (`recordOutbound`).
- `@practice-library/ai-runtime`: the AI gateway client (chat completions, a messages adapter, audio transcription) and the model-id role constants; the caller passes the gateway address and key.
- `@practice-library/chain-ledger`: a tamper-evident append-only hash chain for SQL tables (the hash, the append sequence and the verify walk).
- `@practice-library/rate-limit`: caller-IP extraction and hashing, and an in-memory limiter.
- `@practice-library/worker-kit`: the primitives a Worker needs to serve HTML and JSON (router, security headers with a script nonce, cookies, JSON bodies, signed webhooks, service bindings).

## Packages

Each package is installed by name and loads its built `dist/index.js`. Each carries its contract under `contract/<version>/`; `test/` holds the contract gate that `pr.yml` runs on every pull request. `AGENTS.md` lists the build, test and gate commands; `CHANGELOG.md` the tagged releases.

### @practice-library/error-capture

```ts
import { errorRecorder } from "@practice-library/error-capture";

const recorder = errorRecorder("my-app", () => db);
// In a failing route: record it and answer with one sentence and a status.
const response = await recorder.failResponse(error, "Something went wrong.", "/route");
```

### @practice-library/lane-registry

```ts
import { composeLaneConfig, rowForOrder } from "@practice-library/lane-registry";

const config = composeLaneConfig(registrations, settings);
const row = rowForOrder(config, 1);
```

The command `practice-lane-registrations` writes or checks the generated file.

### @practice-library/pack-spec

```sh
npx practice-pack validate <package dir>
npx practice-pack gen --check <package dir>
```

The package also exports the checks and helpers (`sortKeys`, `formatFault`) from `dist/index.js`. The command runs the built `dist/bin.js` under Node.

### @practice-library/role-gate

```ts
import { roleRefusal } from "@practice-library/role-gate";

const refusal = roleRefusal(roles, role, "read");
if (refusal !== null) return refusal;
```

### @practice-library/send-attempts

```ts
import { recordOutbound } from "@practice-library/send-attempts";

const { stored } = await recordOutbound(admin, { scope, claimKey, text, result });
```

### @practice-library/telemetry

```ts
import { sink, REQUESTS } from "@practice-library/telemetry";

const requests = sink(REQUESTS, analyticsBinding);
requests.write(event);
```

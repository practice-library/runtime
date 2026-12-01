# easyly-runtime

Easyly's run-time libraries, installed by commit pin:

- `@easyly/error-capture`: uncaught server errors recorded where an operator can see them (the fingerprint, the never-throws capture, the recorder probe).
- `@easyly/telemetry`: Worker telemetry written to Cloudflare Analytics Engine from one declared schema per dataset.
- `@easyly/lane-registry`: the lane registry's logic, written once for every pack (the registrations composed, the optional `join`, the row at a menu number, the registered-row grant test, and the command that writes or checks the generated file).
- `@easyly/pack-spec`: the pack spec's two JSON Schemas, the checks that read a pack's data parts against them, and the generator of the pack's bundle and provenance (the command `easyly-pack`).
- `@easyly/role-gate`: whether a role may act, from a pack's roles file (`roleRefusal`).
- `@easyly/send-attempts`: the store binding for one outbound send attempt (`recordOutbound`).

## Packages

Each package is installed by name and reads from its `src/index.ts`. Each carries its contract under `contract/<version>/`; `test/` holds the contract gate that `pr.yml` runs on every pull request. `AGENTS.md` lists the build, test and gate commands; `CHANGELOG.md` the tagged releases.

### @easyly/error-capture

```ts
import { errorRecorder } from "@easyly/error-capture";

const recorder = errorRecorder("my-app", () => db);
// In a failing route: record it and answer with one sentence and a status.
const response = await recorder.failResponse(error, "Something went wrong.", "/route");
```

### @easyly/lane-registry

```ts
import { composeLaneConfig, rowForOrder } from "@easyly/lane-registry";

const config = composeLaneConfig(registrations, settings);
const row = rowForOrder(config, 1);
```

The command `easyly-lane-registrations` writes or checks the generated file.

### @easyly/pack-spec

```sh
npx easyly-pack validate <package dir>
npx easyly-pack gen --check <package dir>
```

The package also exports the checks and helpers (`sortKeys`, `formatFault`) from `src/index.ts`. The command runs TypeScript source through `tsx`, which the installing package provides.

### @easyly/role-gate

```ts
import { roleRefusal } from "@easyly/role-gate";

const refusal = roleRefusal(roles, role, "read");
if (refusal !== null) return refusal;
```

### @easyly/send-attempts

```ts
import { recordOutbound } from "@easyly/send-attempts";

const { stored } = await recordOutbound(admin, { scope, claimKey, text, result });
```

### @easyly/telemetry

```ts
import { sink, REQUESTS } from "@easyly/telemetry";

const requests = sink(REQUESTS, analyticsBinding);
requests.write(event);
```

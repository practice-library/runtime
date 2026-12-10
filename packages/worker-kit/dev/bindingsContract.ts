// The binding seam's contract, written once and RUN once per adopter.
//
// Copies of one suite drift, and each copy then proves a DIFFERENT subset of
// the same package's behaviour, so the seam is proved by the UNION of the
// suites and by no single one of them: a regression that only one copy's
// extra assertion catches is invisible to the adopters that did not copy it.
// The drift, not the line count, is the reason this file exists.
//
// It is a factory rather than a shared suite file on purpose: the assertions
// are WRITTEN once and EXECUTED once per adopter, against that adopter's own
// module. One adopter's regression still reddens that adopter's suite alone.
//
// It lives in `dev/` beside `playwright.ts`, not `src/`, because a check that
// reads `packages/<pkg>/src` for binding names a Worker must provide should
// not see `GATEWAY_WORKER` below: it is a fixture, not a requirement this
// package places on a deployment.
//
// It imports nothing but `vitest` — no relative import, no `.ts` specifier —
// because a service's `tsconfig` does not set `allowImportingTsExtensions`,
// and a package whose own sources reach across files then fails to typecheck
// inside that service.
import { describe, expect, it } from "vitest";

/** What OpenNext's `getCloudflareContext()` shape narrows to here: the env, or a throw. */
export type BindingLookup = () => Record<string, unknown>;

/**
 * The adopter's env-holder module, narrowed to what the contract reads.
 * Structural rather than imported so this file stays specifier-free.
 */
export interface WorkerEnvModule {
  bindingOf: (name: string, lookup?: BindingLookup) => unknown;
  gatewayFetch: (lookup?: BindingLookup) => ((input: string) => Promise<Response>) | null;
  setWorkerEnv: (env: Record<string, unknown> | null) => void;
}

/**
 * The two specifiers the adopter's own entrypoint and readers use. They cannot
 * live here — an alias such as `@/…` resolves per service — so the service passes both, and
 * the service passes the only thing that is genuinely service-specific.
 */
export interface HolderSpecifiers {
  viaAlias: () => Promise<WorkerEnvModule>;
  viaRelative: () => Promise<WorkerEnvModule>;
}

const envOf =
  (env: Record<string, unknown>): BindingLookup =>
  () =>
    env;

/** OpenNext's `getCloudflareContext()` off-Workers: it THROWS. */
const offWorkers: BindingLookup = () => {
  throw new Error("The host context is not available");
};

/**
 * Declares the whole suite for one adopter. `service` names it in the report so a
 * failure says which service's module broke, not merely which assertion.
 *
 * The branch under test only ever executes in production, which is why the
 * lookup is a parameter: `vi.doMock` cannot intercept the CommonJS `require`
 * of the host adapter package inside the module, so a default argument is the
 * only thing that makes both sides reachable.
 */
export function bindingsContract(service: string, mod: WorkerEnvModule, holder: HolderSpecifiers): void {
  const { bindingOf, gatewayFetch } = mod;

  describe(`${service} — bindingOf`, () => {
    it("finds a binding that is present", () => {
      const svc = { fetch: () => Promise.resolve(new Response("ok")) };
      expect(bindingOf("GATEWAY_WORKER", envOf({ GATEWAY_WORKER: svc }))).toBe(svc);
    });

    it("is null when the binding is absent", () => {
      expect(bindingOf("GATEWAY_WORKER", envOf({}))).toBeNull();
    });

    it("is null off-Workers rather than throwing", () => {
      expect(bindingOf("GATEWAY_WORKER", offWorkers)).toBeNull();
    });
  });

  describe(`${service} — gatewayFetch`, () => {
    it("returns a fetch bound to GATEWAY_WORKER on Workers", async () => {
      const res = new Response("ok");
      // Binding `this` matters and only breaks in production: a bare method
      // reference loses the service receiver.
      const svc = {
        marker: "gateway",
        fetch(this: { marker: string }) {
          expect(this.marker).toBe("gateway");
          return Promise.resolve(res);
        },
      };
      const f = gatewayFetch(envOf({ GATEWAY_WORKER: svc }));
      expect(f).not.toBeNull();
      await expect(f!("https://gateway.invalid/v1/chat/completions")).resolves.toBe(res);
    });

    it("is null off-Workers, so the absence is distinguishable", () => {
      // Off Workers the public `workers.dev` URL is the correct transport and
      // must stay in use — the binding path must not silently take over, and
      // "no binding" must be reportable rather than indistinguishable from a
      // working one.
      expect(gatewayFetch(offWorkers)).toBeNull();
    });

    it("is null when the deployment has other bindings but not this one", () => {
      // The realistic failure is a deployment migrated halfway — a Worker with
      // an env but no `services` block — not an empty env: something is bound,
      // just not the gateway. The caller must fall through to the public URL
      // rather than crash; a missing binding is a config fact, not an exception.
      expect(gatewayFetch(envOf({ ASSETS: {}, SOMETHING_ELSE: {} }))).toBeNull();
    });

    it("never returns global fetch as a stand-in", () => {
      // It guards a
      // future "helpful" default that would re-create the exact ambiguity the
      // seam removed: bound-or-global is indistinguishable at the call site,
      // and on Workers global fetch 404s inside the account.
      expect(gatewayFetch(envOf({}))).not.toBe(globalThis.fetch);
    });

    it("passes the path through to the bound service, host ignored", async () => {
      // The binding addresses the Worker, not a name, so only the path
      // carries meaning — which is why a configured gateway base URL remains
      // a PATH BASE and not an address this Worker resolves.
      let seen = "";
      const svc = {
        fetch(input: string) {
          seen = input;
          return Promise.resolve(new Response("ok"));
        },
      };
      const f = gatewayFetch(envOf({ GATEWAY_WORKER: svc }));
      await f!("https://anything.invalid/v1/chat/completions");
      expect(new URL(seen).pathname).toBe("/v1/chat/completions");
    });
  });

  describe(`${service} — the holder is one holder, whichever specifier reaches it`, () => {
    it("shows an env set through the alias to a reader importing the relative path", async () => {
      // THE TRAP THIS GUARDS. An entrypoint may call `setWorkerEnv` through
      // an alias specifier while a reader calls `gatewayFetch` through a
      // relative one. One module, two specifiers: if they ever resolved to two
      // module records, the entrypoint would set one holder while every reader
      // read the other — `null` for every binding, the caller's fallback path
      // on every call, reported as success. A silent fallback, and nothing
      // else in the suite would notice, because `null` is also the correct
      // answer off-Workers.
      const viaAlias = await holder.viaAlias();
      const viaRelative = await holder.viaRelative();
      const svc = { fetch: () => Promise.resolve(new Response("ok")) };
      viaAlias.setWorkerEnv({ GATEWAY_WORKER: svc });
      try {
        expect(viaRelative.gatewayFetch()).not.toBeNull();
        expect(viaRelative.bindingOf("GATEWAY_WORKER")).toBe(svc);
      } finally {
        // The holder outlives this file, exactly as it outlives a request in an
        // isolate. Leaving an env behind would make a later suite's
        // "off-Workers" case pass for the wrong reason.
        viaAlias.setWorkerEnv(null);
      }
    });
  });
}

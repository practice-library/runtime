import { describe, it, expect, vi } from "vitest";
import {
  binding,
  bindingFetch,
  createWorkerEnv,
  GATEWAY_BINDING,
  type BindingLookup,
} from "../src/bindings";

/** A lookup over a fixed env — the "running in a Worker" case. */
const envOf = (env: Record<string, unknown>): BindingLookup => () => env;

/** A lookup that throws — `getCloudflareContext()` off-Workers, and a
 *  caller's own lookup before any entrypoint has set an env. */
const throwing: BindingLookup = () => {
  throw new Error("not running in a Worker: no env has been set");
};

describe("binding", () => {
  it("returns the named binding when present", () => {
    const svc = { fetch: vi.fn() };
    expect(binding("GATEWAY_WORKER", envOf({ GATEWAY_WORKER: svc }))).toBe(svc);
  });

  it("returns null when the env has no such binding", () => {
    expect(binding("GATEWAY_WORKER", envOf({ OTHER: {} }))).toBeNull();
  });

  it("returns null rather than throwing when the lookup throws", () => {
    // The off-Workers branch. This is the one that only ever runs in
    // production for a caller with a real `getCloudflareContext`, which is
    // exactly why the lookup is a parameter.
    expect(binding("GATEWAY_WORKER", throwing)).toBeNull();
  });

  it("collapses an explicitly undefined binding to null", () => {
    // `wrangler` can hand back a key whose value is undefined; a caller
    // checking `!== null` must not then call `.fetch` on undefined.
    expect(binding("GATEWAY_WORKER", envOf({ GATEWAY_WORKER: undefined }))).toBeNull();
  });

  it("does not treat a falsy-but-present binding as absent", () => {
    // Guards the `?? null` against being written as `|| null`, which would
    // turn an empty string or 0 into "no binding" — wrong for any binding
    // whose value is a plain var rather than a service.
    expect(binding("EMPTY", envOf({ EMPTY: "" }))).toBe("");
    expect(binding("ZERO", envOf({ ZERO: 0 }))).toBe(0);
  });
});

describe("bindingFetch", () => {
  it("returns a fetch bound to the service", async () => {
    const res = new Response("ok");
    // `this` must be the service: an unbound method reference is the classic
    // way this breaks, and it breaks only in production.
    const svc = {
      marker: "gateway",
      fetch(this: { marker: string }) {
        expect(this.marker).toBe("gateway");
        return Promise.resolve(res);
      },
    };
    const f = bindingFetch("GATEWAY_WORKER", envOf({ GATEWAY_WORKER: svc }));
    expect(f).not.toBeNull();
    await expect(f!("https://example.test")).resolves.toBe(res);
  });

  it("returns null when the binding is absent", () => {
    expect(bindingFetch("GATEWAY_WORKER", envOf({}))).toBeNull();
  });

  it("returns null when the lookup throws", () => {
    expect(bindingFetch("GATEWAY_WORKER", throwing)).toBeNull();
  });

  it("does not fall back to global fetch", () => {
    // The whole point: a service off Workers must be able to tell
    // "no binding here" from "bound", so it can choose the public URL
    // deliberately instead of silently 404ing inside the account.
    const globalFetch = globalThis.fetch;
    expect(bindingFetch("GATEWAY_WORKER", envOf({}))).not.toBe(globalFetch);
    expect(bindingFetch("GATEWAY_WORKER", envOf({}))).toBeNull();
  });
});

/* -------------------------------------------------------------- the holder */

describe("createWorkerEnv", () => {
  it("hands out an independent holder each call", () => {
    // THE REASON THIS IS A FACTORY. Two holders must not see each other's env:
    // that is the property a module-level singleton in this shared package
    // would not have, and the one that keeps separate callers from sharing one
    // mutable if they ever come to share a bundle.
    const a = createWorkerEnv();
    const b = createWorkerEnv();
    a.setWorkerEnv({ MARK: "a" });
    expect(a.binding("MARK")).toBe("a");
    expect(b.binding("MARK")).toBeNull();
  });

  it("throws from the lookup until an env has been set", () => {
    const { workerEnv } = createWorkerEnv();
    // `getCloudflareContext()` throws off-Workers, and a caller's "no binding
    // on this deployment" path is written against `binding()` turning that
    // throw into null.
    expect(() => workerEnv()).toThrow("not running in a Worker: no env has been set");
  });

  it("hands the stored env back through the lookup", () => {
    const env = { GATEWAY_WORKER: {} };
    const { setWorkerEnv, workerEnv } = createWorkerEnv();
    setWorkerEnv(env);
    expect(workerEnv()).toBe(env);
  });

  it("keeps working when its members are destructured off the holder", () => {
    // How callers consume it: `export const { setWorkerEnv, workerEnv }`.
    // A member reading `this` would return null here and only here — the
    // classic detached-method break, which shows up only in production.
    const { setWorkerEnv, binding: read, bindingFetch: readFetch, gatewayFetch } = createWorkerEnv();
    const svc = { fetch: () => Promise.resolve(new Response("ok")) };
    setWorkerEnv({ GATEWAY_WORKER: svc, NUM: 7 });
    expect(read<number>("NUM")).toBe(7);
    expect(readFetch("GATEWAY_WORKER")).not.toBeNull();
    expect(gatewayFetch()).not.toBeNull();
  });

  it("treats a null or undefined env as no env at all", () => {
    const holder = createWorkerEnv();
    holder.setWorkerEnv({ NUM: 1 });
    holder.setWorkerEnv(null);
    // Not a throw at the call site: `binding` catches the lookup's throw. This
    // is the reset a caller's test suite performs between cases.
    expect(holder.binding("NUM")).toBeNull();
    holder.setWorkerEnv(undefined);
    expect(holder.binding("NUM")).toBeNull();
  });

  it("reads a later env rather than the one it was given first", () => {
    // An isolate stores env on every invocation, and a Worker may store two
    // different objects over its life: the raw env from `scheduled`, and the
    // OAuth provider's augmented one from `fetch`. The last write must win, or
    // one cron would pin the isolate to a stale env for every request after it.
    const holder = createWorkerEnv();
    holder.setWorkerEnv({ WHO: "first" });
    holder.setWorkerEnv({ WHO: "second" });
    expect(holder.binding("WHO")).toBe("second");
  });

  it("still takes an explicit lookup, which is what the service tests use", () => {
    const holder = createWorkerEnv();
    holder.setWorkerEnv({ GATEWAY_WORKER: { fetch: () => Promise.resolve(new Response()) } });
    // An explicit lookup must WIN over the stored env — a caller's tests pass
    // a fake env in rather than setting one, so a default that overrode the
    // argument would make those suites test nothing.
    expect(holder.binding("GATEWAY_WORKER", envOf({}))).toBeNull();
    expect(holder.bindingFetch("GATEWAY_WORKER", envOf({}))).toBeNull();
    expect(holder.gatewayFetch(envOf({}))).toBeNull();
    expect(holder.binding("X", throwing)).toBeNull();
    expect(holder.bindingFetch("X", throwing)).toBeNull();
    expect(holder.gatewayFetch(throwing)).toBeNull();
  });

  it("binds the service as the receiver of the gateway fetch", async () => {
    const res = new Response("ok");
    const svc = {
      marker: "gateway",
      fetch(this: { marker: string }) {
        expect(this.marker).toBe("gateway");
        return Promise.resolve(res);
      },
    };
    const holder = createWorkerEnv();
    holder.setWorkerEnv({ [GATEWAY_BINDING]: svc });
    const f = holder.gatewayFetch();
    expect(f).not.toBeNull();
    await expect(f!("https://gateway.invalid/v1/chat/completions")).resolves.toBe(res);
  });

  it("looks the gateway up under the name every wrangler.jsonc binds", () => {
    // The constant and the wrangler config files are two halves of one contract,
    // and nothing else in the tree can compare them. A rename here not matched
    // in `wrangler.jsonc` would be invisible: null binding, public URL
    // fallback, 404 inside the account, reported as success.
    expect(GATEWAY_BINDING).toBe("GATEWAY_WORKER");
    const holder = createWorkerEnv();
    holder.setWorkerEnv({ GATEWAY_WORKER: { fetch: () => Promise.resolve(new Response()) } });
    expect(holder.gatewayFetch()).not.toBeNull();
    holder.setWorkerEnv({ SOME_OTHER_GATEWAY: { fetch: () => Promise.resolve(new Response()) } });
    expect(holder.gatewayFetch()).toBeNull();
  });

  it("never answers with global fetch as a stand-in", () => {
    // Guards the whole seam against a future "helpful" default: bound-or-global
    // is indistinguishable at the call site, and on Workers a global fetch of
    // a same-account `workers.dev` URL 404s.
    const holder = createWorkerEnv();
    holder.setWorkerEnv({});
    expect(holder.gatewayFetch()).not.toBe(globalThis.fetch);
    expect(holder.bindingFetch("ANY")).not.toBe(globalThis.fetch);
  });
});

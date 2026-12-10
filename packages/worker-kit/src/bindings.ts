// Reaching a Worker's bindings, in the one shape every service can share.
//
// WHY THIS IS SHAPED THE WAY IT IS, AND WHAT IT DELIBERATELY OMITS. Callers
// run in two different runtimes, so a single service's binding code lifted
// verbatim DOES NOT WORK for all of them, and that is the fact this module is
// shaped by:
//
//   - A plain Worker is handed `env` by the runtime and stores it
//     (`setWorkerEnv(env)` at the top of `fetch` and `scheduled`).
//   - A Next service compiled by OpenNext is not: a Next server function is never
//     handed `env`, so it must call `getCloudflareContext().env` — which
//     additionally THROWS off-Workers rather than returning an empty object.
//
// Those are two genuinely different ways to obtain the same object. So the
// package holds the half that is identical — "given a lookup, read one binding
// and hand back something usable or null" — and every service supplies its own
// lookup. That split is why there is NO default lookup here: a default would
// have to pick one of the two runtimes, and would silently be wrong in the
// other. Services bind their own default at their own seam, which is also what
// makes both branches reachable from a test.
//
// It holds no session, scope, database or product knowledge, which is
// `worker-kit`'s stated charter (see `index.ts`).

/**
 * Reads the current isolate's `env`.
 *
 * MAY THROW, and callers here must assume it does — `getCloudflareContext()`
 * throws off-Workers (vitest, `next dev`), and a plain Worker's lookup throws
 * before any entrypoint has set an env. `binding()` below is the one place
 * that has to know it.
 */
export type BindingLookup = () => Record<string, unknown>;

/**
 * One named binding, or `null` when it is absent OR when there is no Worker
 * env at all.
 *
 * Collapsing those two cases is deliberate: every caller treats them identically ("this deployment
 * cannot do that"), and keeping them apart only produced three different
 * try/catch shapes for one question.
 */
export function binding<T>(name: string, lookup: BindingLookup): T | null {
  try {
    return (lookup()[name] as T | undefined) ?? null;
  } catch {
    return null;
  }
}

/**
 * A `fetch` bound to a service binding, or `null` when this deployment has no
 * such binding.
 *
 * `null` rather than a throw, and rather than falling back to global `fetch`,
 * because the caller's two situations are different and only it can choose:
 * a gateway client may want "use the binding or report that there is
 * none", while a service hosted outside Workers legitimately wants the public
 * URL. A fallback baked in here would make that path indistinguishable from the
 * Workers path, which is the exact confusion this function exists to remove.
 *
 * A SERVICE BINDING IS TRANSPORT, NOT AUTHORIZATION. The target service still
 * checks the `Authorization` header; a binding is no bypass. A caller that
 * passes a placeholder string as the Bearer token gets a 401 on every request.
 * Whatever calls this still needs its own secret.
 */
export function bindingFetch(name: string, lookup: BindingLookup): typeof fetch | null {
  const svc = binding<{ fetch: typeof fetch }>(name, lookup);
  return svc ? svc.fetch.bind(svc) : null;
}

/* ------------------------------------------------------------- the holder */

/**
 * The service binding name a Worker uses to reach the AI gateway service.
 *
 * A DEPLOYMENT FACT, DECLARED ONCE. Each consuming Worker's `wrangler.jsonc`
 * binds the name `GATEWAY_WORKER` to the gateway service. A binding name
 * is one half of a contract whose other half is in a config file: renaming it
 * in `wrangler.jsonc` and missing one source copy does not fail to build, does
 * not fail a test, and does not crash at runtime — `binding()` answers `null`,
 * the caller falls back to the public URL, and on Workers that URL 404s inside
 * the account. That is a silent fallback arriving through a typo. One
 * constant, every call site.
 */
export const GATEWAY_BINDING = "GATEWAY_WORKER";

/**
 * One service's env seam: somewhere to put the `env` the runtime handed the
 * entrypoint, plus the reads that default to it.
 */
export interface WorkerEnvHolder {
  /** Store this isolate's `env`. Called at the top of every entrypoint. */
  setWorkerEnv(env: unknown): void;
  /** This holder's lookup. THROWS until `setWorkerEnv` has been called. */
  readonly workerEnv: BindingLookup;
  /** {@link binding}, defaulting to this holder's lookup. */
  binding<T>(name: string, lookup?: BindingLookup): T | null;
  /** {@link bindingFetch}, defaulting to this holder's lookup. */
  bindingFetch(name: string, lookup?: BindingLookup): typeof fetch | null;
  /** `bindingFetch(GATEWAY_BINDING, …)` — the AI gateway, or `null`. */
  gatewayFetch(lookup?: BindingLookup): typeof fetch | null;
}

/**
 * A FACTORY, NOT A SINGLETON, AND THE DIFFERENCE IS THE WHOLE POINT.
 *
 * Without this, each service writes the same twelve lines: a module-level
 * `let current`, a `setWorkerEnv` that assigns it, a `workerEnv` lookup that
 * throws until it is set, and one-line wrappers binding that lookup as the
 * default.
 *
 * The obvious extraction is to lift `current` up here, and it is the one thing
 * this function deliberately does NOT do. A module-level mutable in a SHARED
 * package is a different object from a module-level mutable in a service:
 *
 *   1. ONE INSTANCE PER BUNDLE BECOMES ONE INSTANCE PER RESOLUTION. If this
 *      module is ever instantiated twice in one bundle — a deep import beside
 *      the package entry, a vitest alias resolving where node resolution does
 *      not, a future dual build — a package singleton silently SPLITS. The
 *      entrypoint sets one copy, every reader reads the other, every binding
 *      answers `null`, and every gateway call takes the caller's fallback path
 *      while reporting success: a silent fallback reached by a new route.
 *   2. EVERY CONSUMER SHARES IT. Today each service is its own Worker and its own
 *      bundle, so the blast radius is one. That is a property of today's
 *      deployment topology, not of the code, and it is not one this package
 *      should silently depend on.
 *
 * A factory has neither problem and removes the same duplication: the state
 * lives in the service module that calls it, exactly where it lives today, and the
 * package stays STATELESS — which is also why it can be tested exhaustively.
 *
 * WHY A PER-ISOLATE MUTABLE IS SAFE AT ALL, when the CSP nonce (see
 * `securityHeaders.ts`) must not be one. A Workers isolate serves concurrent
 * requests from one module instance, so a module-scope mutable is shared
 * across them; the CSP nonce could not live there because a nonce is per-response DATA, unique by
 * construction, and one request reading another's nonce is both wrong and a
 * disclosure. `env` is the opposite kind of value: it is the deployment's
 * BINDINGS AND VARS — configuration materialised from `wrangler.jsonc` and the
 * secret store, carrying nothing derived from any request. Every invocation in
 * an isolate is handed an env with the same binding names bound to the same
 * targets, so a request that stores env, awaits, and resumes after another
 * request has overwritten it reads a value indistinguishable from the one it
 * stored. The interleave exists and has no observable effect, which is not
 * true of a nonce and is the reason the two cases differ.
 *
 * ONE KNOWN EXCEPTION, stated rather than left to be found: a Worker
 * wrapped by an OAuth provider library may have `scheduled` store the raw
 * runtime `env` while `fetch` stores the object the library passes on, which is
 * that env plus an `OAUTH_PROVIDER` utility. So identity is NOT invariant
 * across such an isolate — only content, for every key read through this seam.
 * As long as nothing looks `OAUTH_PROVIDER` up through a holder (routes take it
 * off their own `ctx.env`), the two are interchangeable. A binding
 * present on only ONE of the objects a service stores would break that argument,
 * and is the thing to check before adding one.
 */
export function createWorkerEnv(): WorkerEnvHolder {
  let current: Record<string, unknown> | null = null;

  /**
   * THROWS when nothing has set it — off-Workers (vitest) and, importantly, in
   * a Worker whose entrypoint forgot to call `setWorkerEnv`. The throw is
   * deliberate: `getCloudflareContext()` throws too, `binding()` catches it and answers `null`, and every "no
   * binding on this deployment" path in a caller is written against that
   * answer. Returning an empty object would quietly change what those do.
   */
  const workerEnv: BindingLookup = () => {
    if (!current) throw new Error("not running in a Worker: no env has been set");
    return current;
  };

  // Every member is a closure over `current`, and none reads `this`, so
  // `export const { setWorkerEnv, workerEnv } = createWorkerEnv()` — which is
  // the expected way to consume this — cannot detach a method from its state.
  return {
    setWorkerEnv(env: unknown): void {
      current = (env ?? null) as Record<string, unknown> | null;
    },
    workerEnv,
    binding: <T>(name: string, lookup: BindingLookup = workerEnv): T | null => binding<T>(name, lookup),
    bindingFetch: (name: string, lookup: BindingLookup = workerEnv): typeof fetch | null =>
      bindingFetch(name, lookup),
    gatewayFetch: (lookup: BindingLookup = workerEnv): typeof fetch | null =>
      bindingFetch(GATEWAY_BINDING, lookup),
  };
}

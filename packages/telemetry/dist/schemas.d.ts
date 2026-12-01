/**
 * One point per served request, from every Worker in the fleet.
 *
 * `index1` is the app, not the route. AE samples by index, and there are four
 * apps against an unbounded number of routes — an index with high cardinality
 * gets sampled into uselessness, which is the documented failure mode rather
 * than a guess.
 *
 * `route` is the router's PATTERN, never the resolved path (the sibling package's `match()` gained
 * `pattern` for exactly this): `/enter/:tenantId`
 * is one value, `/enter/<uuid>` is one value per tenant.
 */
export declare const REQUESTS: import("./dataset.js").DatasetSchema<"app" | "route" | "method" | "outcome" | "detail" | "referrer_host" | "country" | "client_kind", "status" | "duration_ms", "verify_ms" | "jwks_ms" | "memberships_ms">;
/**
 * One point per cron job the host app's dispatcher fires.
 *
 * Until now these outcomes went to `console.log` and nowhere else. Workers Logs
 * are a live tail, not a store: nothing aggregates them, and "did the 03:00 job
 * run every night this week" is unanswerable from them. That is the gap
 * `agent_runs` was filling, in a table with no retention.
 *
 * `ok` is a double rather than a blob so `avg(double1)` is the success rate
 * directly — AE has no booleans, and a `'true'`/`'false'` blob makes the
 * simplest question a case expression.
 */
export declare const JOBS: import("./dataset.js").DatasetSchema<"app" | "outcome" | "detail" | "job", "status" | "duration_ms" | "ok", never>;
/** Every dataset this repo writes — what wrangler must bind, in one list. */
export declare const DATASETS: readonly [import("./dataset.js").DatasetSchema<"app" | "route" | "method" | "outcome" | "detail" | "referrer_host" | "country" | "client_kind", "status" | "duration_ms", "verify_ms" | "jwks_ms" | "memberships_ms">, import("./dataset.js").DatasetSchema<"app" | "outcome" | "detail" | "job", "status" | "duration_ms" | "ok", never>];

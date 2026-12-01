// Reading the datasets back — generated from the schema, never typed by hand.
//
// This exists because of a failure this repo keeps finding in its own work, in
// earlier work: a dataset that cannot be read back is the same failure.
// A telemetry dataset that nobody can query is exactly that shape — the writes
// succeed, the cost is real, and the value is zero until somebody works out
// which slot `blob3` is. Three months later the rows expire unread.
//
// The slot order lives in `schemas.ts`. So does the SQL. `select blob2 as route`
// is not something anybody should have to reconstruct, and reconstructing it
// WRONG produces a query that runs, returns rows, and answers a different
// question than the one asked — the same silent-wrongness that made
// `defineDataset` refuse a duplicate name.
//
// WHY EVERY QUERY IN THIS FILE IS GRANDFATHERED IN THE EXPORT-ADOPTION RATCHET,
// measured 2026-08-28 while adding `acquisitionSummarySql`. It is not neglect,
// and the cause is structural rather than a missing afternoon's work: this
// package ships RAW TypeScript (`"exports": "./src/index.ts"`) with
// extensionless relative imports, because every consumer is an app that bundles
// it. Plain Node cannot load that — `node --experimental-strip-types` fails on
// `./dataset` with ERR_MODULE_NOT_FOUND — and every ops tool in `` is
// plain-node `.mjs`. So the natural adopter, a `pnpm telemetry-query` that
// prints and runs these, CANNOT IMPORT THEM without either a build step this
// package deliberately does not have (`build` is `tsc --noEmit`) or a second
// copy of the SQL, which is the drift this whole module exists to prevent.
//
// The honest options were therefore: give the package a real build, or record
// the debt. Recorded, because a build here changes how four apps consume it and
// is not 's to decide. What a session CAN do today is call these from
// anything the apps' bundler already covers, or paste the printed SQL into the
// dashboard's Analytics Engine console. Filed as the reason, so the next reader
// does not rediscover it by writing the tool and hitting the same wall.
//
// The SQL API is at
//   POST https://api.cloudflare.com/client/v4/accounts/{account}/analytics_engine/sql
// with the query as the raw body and an API token in `Authorization`. It speaks
// a ClickHouse dialect; `dataset` is the table name and every row also carries
// `timestamp` and `_sample_interval` (the sampling divisor — SUM it, do not
// COUNT rows, or a sampled dataset under-reports).

import { allDoubles, type DatasetSchema } from "./dataset.js";
import { REQUESTS } from "./schemas.js";

/**
 * `blob6` for `"referrer_host"` — the slot number DERIVED, never counted by
 * hand.
 *
 * This file's header names the exact failure it prevents: reconstructing a
 * slot wrong produces a query that runs, returns rows, and answers a different
 * question. That risk grew when three slots were appended, so the
 * hand-written aggregates below now ask the schema instead of asserting a
 * number, and `test/sql.test.ts` checks the ones that still spell it out.
 */
export function blobSlot<B extends string>(schema: DatasetSchema<B, string, string>, name: B): string {
  const i = schema.blobs.indexOf(name);
  // Unreachable through the type, and thrown anyway: a `blobNaN` in generated
  // SQL is the silent-wrongness this whole module exists to prevent.
  if (i < 0) throw new Error(`no blob named ${name} in ${schema.dataset}`);
  return `blob${i + 1}`;
}

/** `blob1 as app, blob2 as route, …` for one schema. */
export function selectList<B extends string, D extends string, OD extends string>(
  schema: DatasetSchema<B, D, OD>,
): string {
  const parts = ["index1 as " + schema.index];
  schema.blobs.forEach((name, i) => parts.push(`blob${i + 1} as ${name}`));
  // The combined list: a reader that skipped the appended slots would
  // generate SQL that cannot see the columns the writer is filling.
  allDoubles(schema).forEach((name, i) => parts.push(`double${i + 1} as ${name}`));
  return parts.join(", ");
}

/**
 * Every field of a dataset, by name, for the last `hours`.
 *
 * The default is 24 hours rather than "everything" because a dataset with no
 * time bound scans three months and burns the read-query allowance to answer a
 * question about this morning.
 */
export function rawQuery<B extends string, D extends string, OD extends string>(
  schema: DatasetSchema<B, D, OD>,
  hours = 24,
): string {
  return (
    `select timestamp, ${selectList(schema)}, _sample_interval\n` +
    `from ${schema.dataset}\n` +
    `where timestamp > now() - interval '${hours}' hour\n` +
    `order by timestamp desc\n` +
    `limit 100`
  );
}

/**
 * Requests per route with the error rate — the query this fleet actually needs.
 *
 * `sum(_sample_interval)` rather than `count()`: AE samples under load and the
 * sample interval is the number of real events each stored row stands for.
 * `count()` on a sampled dataset silently under-reports, and under-reporting an
 * error rate is the wrong direction to be wrong in.
 */
export function requestSummarySql(hours = 24): string {
  return (
    `select blob1 as app, blob2 as route,\n` +
    `       sum(_sample_interval) as requests,\n` +
    `       sum(if(double1 >= 500, _sample_interval, 0)) as failures,\n` +
    `       quantileWeighted(0.95)(double2, _sample_interval) as p95_ms\n` +
    `from easyly_requests\n` +
    `where timestamp > now() - interval '${hours}' hour\n` +
    `group by app, route\n` +
    `order by requests desc`
  );
}

/**
 * Where the front door's traffic came from, and how much of it was
 * real.
 *
 * WRITTEN BECAUSE THE ALTERNATIVE IS A WRITE-ONLY FIELD. Three dimensions
 * nobody queries are worse than none: they cost a slot each, permanently, and
 * they give a reader the impression the question is answered. This is the query
 * that makes them worth their slots, and it lives beside the declaration for
 * the same reason `selectList` does — a slot cannot exist in one and not the
 * other.
 *
 * `client_kind` IS A GROUPING COLUMN RATHER THAN A FILTER, deliberately. The
 * obvious query is `where client_kind = 'human'`, and it hides the number that
 * matters most right now: a sitemap and an Open Graph card were added, so
 * crawler and link-preview traffic is EXPECTED to rise against the front door.
 * Filtering it out would make a change that worked look like no change at all.
 * Reported side by side, a jump in bots next to a flat human count is legible
 * as what it is.
 *
 * `route` JOINED THE GROUPING on 2026-08-31, and it was a correction
 * rather than an enrichment. `client_kind` comes from `clientKindOf`, which
 * reads the USER-AGENT — so it catches a declared crawler and cannot catch a
 * vulnerability scanner that spoofs a browser. The first live run of
 * `pnpm acquisition` measured the cost: the leading routes were
 * scanner probes, namely WordPress-style paths under a dozen prefixes, `/xmlrpc.php`, `/.env` and
 * `/.git/config`. This fleet serves no WordPress and no PHP. Without `route` in
 * the grouping there is no way to subtract them, and the query answers "how
 * much demand do we have" with a number made mostly of probes — on the eve of a
 * launch, the worst moment for a flattering measurement.
 *
 * The consumer decides what is a probe (`acquisition-report`'s
 * `isProbe`); this only makes the decision POSSIBLE by carrying the one
 * dimension that distinguishes a scan from a visit.
 *
 * `sum(_sample_interval)` for the same reason as `requestSummarySql`: AE
 * samples under load, and `count()` under-reports silently.
 */
export function acquisitionSummarySql(hours = 24): string {
  return (
    `select ${blobSlot(REQUESTS, "app")} as app, ${blobSlot(REQUESTS, "referrer_host")} as referrer_host,\n` +
    `       ${blobSlot(REQUESTS, "country")} as country, ${blobSlot(REQUESTS, "client_kind")} as client_kind,\n` +
    `       ${blobSlot(REQUESTS, "route")} as route,\n` +
    `       sum(_sample_interval) as requests\n` +
    `from easyly_requests\n` +
    `where timestamp > now() - interval '${hours}' hour\n` +
    `group by app, referrer_host, country, client_kind, route\n` +
    `order by requests desc`
  );
}

/**
 * Did each cron job run, and did it work.
 *
 * The question `agent_runs` was accumulating 717 unpruned rows in Supabase to
 * answer, asked of a store that expires by itself.
 */
export function jobSummarySql(hours = 24): string {
  return (
    `select blob2 as job,\n` +
    `       sum(_sample_interval) as runs,\n` +
    `       avg(double1) as ok_rate,\n` +
    `       max(timestamp) as last_run\n` +
    `from easyly_jobs\n` +
    `where timestamp > now() - interval '${hours}' hour\n` +
    `group by job\n` +
    `order by last_run desc`
  );
}

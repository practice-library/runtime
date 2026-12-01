import { type DatasetSchema } from "./dataset.js";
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
export declare function blobSlot<B extends string>(schema: DatasetSchema<B, string, string>, name: B): string;
/** `blob1 as app, blob2 as route, …` for one schema. */
export declare function selectList<B extends string, D extends string, OD extends string>(schema: DatasetSchema<B, D, OD>): string;
/**
 * Every field of a dataset, by name, for the last `hours`.
 *
 * The default is 24 hours rather than "everything" because a dataset with no
 * time bound scans three months and burns the read-query allowance to answer a
 * question about this morning.
 */
export declare function rawQuery<B extends string, D extends string, OD extends string>(schema: DatasetSchema<B, D, OD>, hours?: number): string;
/**
 * Requests per route with the error rate — the query this fleet actually needs.
 *
 * `sum(_sample_interval)` rather than `count()`: AE samples under load and the
 * sample interval is the number of real events each stored row stands for.
 * `count()` on a sampled dataset silently under-reports, and under-reporting an
 * error rate is the wrong direction to be wrong in.
 */
export declare function requestSummarySql(hours?: number): string;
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
export declare function acquisitionSummarySql(hours?: number): string;
/**
 * Did each cron job run, and did it work.
 *
 * The question `agent_runs` was accumulating 717 unpruned rows in Supabase to
 * answer, asked of a store that expires by itself.
 */
export declare function jobSummarySql(hours?: number): string;

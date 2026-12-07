// The EVENT half — what goes IN the slots, as opposed to which slot it lands in.
//
// The finding that produced this file is worth stating precisely because
// the first thing this file was asked to check turned out to be FINE.
//
// SLOT ORDER WAS NEVER AT RISK. `dataset.ts`'s header warns that "the moment
// two call sites write the same dataset in a different order, the dataset is
// corrupt in a way NOTHING reports", and `/` repeats it. Measured
// across the tree on 2026-08-25: `defineDataset` is called in exactly one place
// (`schemas.ts`), no app declares `blobs:`/`doubles:` anywhere, and the only
// `writeDataPoint` references outside this package are test fakes. Three apps
// write these two datasets — and all
// three import `REQUESTS`/`JOBS` and hand `write()` a NAMED object. `toDataPoint`
// is the single thing that knows a name is `blob3`. The hazard is closed by
// construction, exactly as designed.
//
// THE HAZARD ONE LEVEL UP WAS OPEN, and it is the same failure wearing a
// different hat. Slot order decides WHERE a value lands; it says nothing about
// WHAT the value is. Both datasets carry a `outcome` blob whose whole purpose is
// to be a small closed set — `schemas.ts` says `outcome` exists "so the dataset
// can be grouped by it without a case expression over status codes, and so a new
// status code cannot quietly create a new group". That vocabulary was written
// out THREE times, in three app files a package boundary apart:
//
//   - `outcomeOf` was BYTE-IDENTICAL in two apps' `lib/telemetry.ts` files
//     (the same function body
//     in both). Two copies, one dataset, nothing comparing them.
//   - The JOBS vocabulary — `ok ? "ok" : "failed"` — was built independently in
//     one app's `lib/telemetry.ts` and inline in another app's worker.
//
// If one copy drifts, `blob4` carries two vocabularies in ONE dataset and every
// `group by blob4` silently splits or merges buckets. That has the SAME
// irreparable property the slot-order warning turns on: the rows are immutable,
// no migration can fix them, and they simply expire three months later. It is a
// quieter failure than a slot swap and a harder one to notice, because each
// individual row is well-formed.
//
// So the vocabulary now lives beside the schema that declares the slot, and the
// apps keep only what is genuinely theirs: their NAME, and which binding to
// reach for. Those two are real per-app facts — `sink()`'s own header explains
// why the lookup cannot be shared ("a plain Worker is handed `env` by the
// runtime and an OpenNext app must call `getCloudflareContext()`").
//
// THESE BUILD EVENTS, THEY DO NOT WRITE THEM. A function taking a `Sink` would
// have to be passed one, and the apps differ on where the sink comes from and
// when it is created (per invocation, for the 250-point budget). Returning the
// event keeps that decision with the app and this file's job to one thing.

import type { REQUESTS, JOBS } from "./schemas.js";
import type { EventFor } from "./dataset.js";
import { truncateBytes } from "./dataset.js";
import type { ClientKind } from "./acquisition.js";

export { acquisitionOf, clientKindOf, countryOf, referrerHostOf } from "./acquisition.js";
export type { Acquisition, AcquisitionSource, ClientKind } from "./acquisition.js";

/**
 * HTTP status → the request dataset's `outcome` bucket.
 *
 * Four values, deliberately, and the split of 404/405 away from the rest of 4xx
 * is the one worth keeping: "nothing serves this path" and "you asked wrongly"
 * are different operational facts, and folding them together is what makes a
 * routing regression look like client noise.
 */
export function outcomeOf(status: number): string {
  if (status >= 500) return "error";
  if (status === 404 || status === 405) return "notfound";
  if (status >= 400) return "client";
  return "ok";
}

/**
 * The cap that guarantees the appended acquisition fields fit.
 *
 * `easyly_requests`'s blob budget is 16 KB spent LEFT TO RIGHT, and
 * `referrer_host`/`country`/`client_kind` had to be appended AFTER the
 * free-form `detail` because slot order is permanent. A cap on `detail` is what
 * makes starving them impossible rather than merely unlikely. 512 bytes is far
 * more than any detail this fleet writes — they are short tags like "no route"
 * — and a detail nobody reads past the first line is not worth the three
 * dimensions it would displace.
 */
export const MAX_DETAIL_BYTES = 512;

/** What a caller knows about one served request. */
export interface RequestFields {
  /** The router's PATTERN, never the resolved path — see `REQUESTS`. */
  route: string;
  method: string;
  status: number;
  /** `Date.now()` at the top of the handler; the duration is derived here. */
  startedAt: number;
  detail?: string;
  /**
   * 's appended phase timings. Absent for a service that does not measure
   * them, which is every app but one — `toDataPoint` writes 0, and
   * `schemas.ts` records that 0 means "not measured" rather than "instant".
   */
  phases?: { verify_ms?: number; jwks_ms?: number; memberships_ms?: number };
  /** Injected only by tests that need a fixed duration. */
  now?: () => number;
  /** Acquisition. Absent for a service that does not measure it. */
  referrerHost?: string | null;
  country?: string | null;
  clientKind?: ClientKind | null;
}

/** One served request, as the `easyly_requests` event. */
export function requestEvent(app: string, fields: RequestFields): EventFor<typeof REQUESTS> {
  const now = fields.now ?? Date.now;
  return {
    index: app,
    app,
    route: fields.route,
    method: fields.method,
    outcome: outcomeOf(fields.status),
    detail: fields.detail === undefined ? null : truncateBytes(fields.detail, MAX_DETAIL_BYTES),
    referrer_host: fields.referrerHost ?? null,
    country: fields.country ?? null,
    client_kind: fields.clientKind ?? null,
    status: fields.status,
    duration_ms: now() - fields.startedAt,
    verify_ms: fields.phases?.verify_ms ?? 0,
    jwks_ms: fields.phases?.jwks_ms ?? 0,
    memberships_ms: fields.phases?.memberships_ms ?? 0,
  };
}

/** What a caller knows about one job outcome. */
export interface JobFields {
  job: string;
  ok: boolean;
  detail?: string | null;
  /**
   * Omit when the caller does not know it. A cron seam called at the END of a
   * job has no idea when it began, and 0 ("not measured") is the honest value —
   * a fabricated 3 ms would read as a job that finished instantly.
   *
   * `null` is accepted alongside `undefined` because the host app's dispatcher
   * genuinely carries nullable outcomes, and both mean the same thing here.
   * Narrowing this to `number | undefined` would only push a `?? 0` back out to
   * the call site — which is the derivation this module exists to own.
   */
  ms?: number | null;
  /** HTTP status, where the job was invoked over HTTP. 0 otherwise. */
  status?: number | null;
}

/**
 * One job outcome, as the `easyly_jobs` event.
 *
 * `outcome` and `ok` are BOTH derived from the same boolean here, which is the
 * point: they were derived separately in two apps, and a dataset where
 * `blob3='ok'` disagrees with `double1=0` is unqueryable in a way no reader
 * would think to check for.
 */
export function jobEvent(app: string, fields: JobFields): EventFor<typeof JOBS> {
  return {
    index: app,
    app,
    job: fields.job,
    outcome: fields.ok ? "ok" : "failed",
    detail: fields.detail ?? null,
    ok: fields.ok ? 1 : 0,
    duration_ms: fields.ms ?? 0,
    status: fields.status ?? 0,
  };
}

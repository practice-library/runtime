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

/**
 * Where a visit came from, as a HOST — or `null`, which is the common case.
 *
 * Returns null for an absent, unparseable or SAME-ORIGIN referrer. That last
 * one is the important exclusion: internal navigation is not acquisition, and
 * counting it would make the top traffic source always be ourselves.
 *
 * The host only, never the full `Referer`. A full referrer carries the path and
 * query of the page somebody came from, which routinely holds search terms,
 * session ids and tokens; the host answers the question completely and carries
 * none of it.
 */
export function referrerHostOf(referer: string | null | undefined, selfHost: string): string | null {
  // TWO EQUIVALENT MUTANTS LIVE IN THIS FUNCTION, DELIBERATELY UNSUPPRESSED
  // and they are equivalent for the same reason: three guards that
  // agree. Deleting the falsy check below sends `null`, `undefined` and `""`
  // into `new URL`, which throws on all three, and the catch returns null.
  // Emptying the catch's own `return null` leaves `host` unassigned, and the
  // `!host` guard at the bottom returns null. Both probed, not argued. Both
  // guards stay: each one is the honest statement of its own case, and a
  // reader should not have to trace two hops to learn that a missing Referer
  // is not an attribution.
  if (!referer) return null;
  let host: string;
  try {
    host = new URL(referer).host;
  } catch {
    // A malformed Referer is a header we did not write and cannot trust; it is
    // not an error worth surfacing, it is simply not an attribution.
    return null;
  }
  if (!host || host === selfHost) return null;
  return host;
}

/**
 * Whether a request looks like a person or a crawler.
 *
 * DELIBERATELY COARSE — two values, not a bot taxonomy. The question this
 * exists to answer is "is the traffic on the front door real", and a field with
 * twenty values answers it worse than one with two. Anything claiming to be a
 * bot, crawler or spider is one; everything else is counted as a person, which
 * is the honest default because a bot that hides is not detectable here anyway
 * and pretending otherwise would put false precision on the number.
 *
 * It matters NOW because a sitemap and a robots.txt pointing at
 * it were added, which by design increases crawler traffic against the very page the
 * numbers are meant to measure.
 */
export function clientKindOf(userAgent: string | null | undefined): "human" | "bot" {
  const ua = (userAgent ?? "").toLowerCase();
  // Every real browser sends a user-agent. An absent one is a script, and
  // calling it a person inflates exactly the number this field protects.
  if (!ua) return "bot";
  return CRAWLER.test(ua) ? "bot" : "human";
}

/**
 * LINK-PREVIEW FETCHERS ARE BOTS, and this is the group that is easiest to get
 * wrong — the first draft of this function classified them as people.
 *
 * `facebookexternalhit`, `WhatsApp/2.x`, Slackbot, Twitterbot and the rest
 * fetch a page to render a card, not because somebody is reading it. They are
 * TRIGGERED by a human sharing a link, which is what makes counting them as
 * humans so tempting and so wrong: one share can produce several fetches and
 * no visit at all.
 *
 * It matters acutely right now. The Open Graph card these
 * fetchers exist to render was added, so the change that made the link shareable is the
 * same change that put this traffic on the front door. Counting it as arrivals
 * would have shown a jump in visitors caused entirely by our own tag.
 */
const CRAWLER =
  /bot|crawl|spider|slurp|headless|preview|monitor|curl|wget|python-|scan|facebookexternalhit|whatsapp|telegram|slack|twitter|linkedin|discord|embedly|quora link|skypeuripreview|vkshare|redditbot/;

/** Two values, never a taxonomy — see `clientKindOf`. */
export type ClientKind = "human" | "bot";

/** The three acquisition dimensions, derived from one request. */
export interface Acquisition {
  referrerHost: string | null;
  country: string | null;
  clientKind: ClientKind;
}

/**
 * The minimum of a `Request` these three fields need.
 *
 * A structural type rather than the DOM/Workers `Request`, so a test can pass
 * two headers and a country instead of constructing a whole request, and so
 * this package keeps compiling in a plain Node build with no Workers types.
 */
export interface AcquisitionSource {
  headers: { get(name: string): string | null };
  /**
   * Cloudflare's per-request geo. Absent off Workers, and off Cloudflare.
   *
   * TYPED AS `unknown` ON PURPOSE, and narrowed in `countryOf`. The Workers
   * type for `Request.cf` is a UNION — `IncomingRequestCfProperties`, which
   * carries `country`, and `RequestInitCfProperties`, which does not, because
   * an outbound request may set cache and TLS options with no geo at all. A
   * structural `{ country?: string }` therefore does not accept a real
   * `Request`: TypeScript correctly reports that one arm of the union has no
   * property in common. Widening the declared shape to make it fit would be a
   * lie in the other direction. So this package states what it actually knows —
   * some object may be here — and checks at runtime, which is also what makes
   * it valid off Workers, where `cf` is simply absent.
   */
  cf?: unknown;
}

/**
 * All three acquisition dimensions from one request, DERIVED ONCE.
 *
 * A single function rather than three call sites reading three headers, because
 * a host app records a request from six places and a seventh that forgot one of
 * them would not fail anything — it would quietly write `null` and read as
 * "direct traffic from an unknown country", which is a wrong answer rather than
 * a missing one. `requestRecorder` in the host app binds this once per request so
 * a new call site cannot omit it at all.
 */
export function acquisitionOf(req: AcquisitionSource, selfHost: string): Acquisition {
  return {
    referrerHost: referrerHostOf(req.headers.get("referer"), selfHost),
    country: countryOf(req),
    clientKind: clientKindOf(req.headers.get("user-agent")),
  };
}

/**
 * The visitor's country, as a two-letter code, or null when it is not known.
 *
 * `request.cf.country` FIRST and the header second, because they are not the
 * same guarantee: `cf` is populated by the runtime on every Workers request,
 * while `CF-IPCountry` is a header — present only when the zone enables IP
 * geolocation, and, being a header, forgeable by a client talking to the
 * Worker's `workers.dev` address directly. Preferring `cf` means the trusted
 * source wins wherever it exists and the header is only a fallback for the
 * places it does not.
 *
 * `XX` (unknown) and `T1` (Tor) are Cloudflare's own non-answers, and they are
 * normalised to null rather than stored: a country column where the most common
 * value is the string "XX" invites somebody to plot it as a country.
 */
export function countryOf(req: AcquisitionSource): string | null {
  const cf = req.cf;
  const fromCf =
    typeof cf === "object" && cf !== null && typeof (cf as { country?: unknown }).country === "string"
      ? ((cf as { country: string }).country)
      : null;
  // ONE EQUIVALENT MUTANT ON THE NEXT LINE: the `""` fallback can be
  // any string, because the length check below rejects everything that is not
  // exactly two characters. `""` is kept as the one that says "nothing here".
  const raw = (fromCf ?? req.headers.get("cf-ipcountry") ?? "").toUpperCase();
  if (raw.length !== 2 || raw === "XX" || raw === "T1") return null;
  return raw;
}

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

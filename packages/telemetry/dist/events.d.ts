import type { REQUESTS, JOBS } from "./schemas.js";
import type { EventFor } from "./dataset.js";
/**
 * HTTP status → the request dataset's `outcome` bucket.
 *
 * Four values, deliberately, and the split of 404/405 away from the rest of 4xx
 * is the one worth keeping: "nothing serves this path" and "you asked wrongly"
 * are different operational facts, and folding them together is what makes a
 * routing regression look like client noise.
 */
export declare function outcomeOf(status: number): string;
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
export declare const MAX_DETAIL_BYTES = 512;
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
export declare function referrerHostOf(referer: string | null | undefined, selfHost: string): string | null;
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
export declare function clientKindOf(userAgent: string | null | undefined): "human" | "bot";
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
    headers: {
        get(name: string): string | null;
    };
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
export declare function acquisitionOf(req: AcquisitionSource, selfHost: string): Acquisition;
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
export declare function countryOf(req: AcquisitionSource): string | null;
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
    phases?: {
        verify_ms?: number;
        jwks_ms?: number;
        memberships_ms?: number;
    };
    /** Injected only by tests that need a fixed duration. */
    now?: () => number;
    /** Acquisition. Absent for a service that does not measure it. */
    referrerHost?: string | null;
    country?: string | null;
    clientKind?: ClientKind | null;
}
/** One served request, as the `easyly_requests` event. */
export declare function requestEvent(app: string, fields: RequestFields): EventFor<typeof REQUESTS>;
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
export declare function jobEvent(app: string, fields: JobFields): EventFor<typeof JOBS>;

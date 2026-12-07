import type { REQUESTS, JOBS } from "./schemas.js";
import type { EventFor } from "./dataset.js";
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

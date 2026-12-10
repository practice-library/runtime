export interface ExtractCallerIpOptions {
    /** Checked in order; the first present, non-empty value wins. Default is
     * `cf-connecting-ip` (set by the host on every Worker request, and
     * overwritten by the host so a client cannot forge it) then
     * `x-forwarded-for` for local development. See the module header for why
     * that order is a security property and not a preference. */
    headerNames?: string[];
    /** Returned when no header yields a value. Default "unknown" — and worth knowing what it means: every caller that lands on
     * the fallback shares ONE rate-limit bucket. That is the honest behaviour for
     * a limiter that cannot tell callers apart, and it is why the header list
     * above matters more than the window sizes do. */
    fallback?: string;
}
/** Works against any Fetch-API-shaped `Request`/`NextRequest` (both expose
 * `.headers.get()`), so this has no framework dependency. */
export declare function extractCallerIp(req: {
    headers: {
        get(name: string): string | null;
    };
}, opts?: ExtractCallerIpOptions): string;
/** sha256 hex digest, so a durable limiter never stores a raw IP. */
export declare function hashIp(ip: string): string;

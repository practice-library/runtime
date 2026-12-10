/**
 * Caller-IP extraction + hashing.
 *
 * Services differ in which headers they check and in what order, and in
 * whether they hash the result -- both are options rather than hardcoded,
 * so a caller can match its existing behavior exactly (or deliberately
 * tighten it, noting the change).
 *
 * ---------------------------------------------------------------------------
 * WHY THE DEFAULT IS `cf-connecting-ip` FIRST.
 *
 * Default is `cf-connecting-ip` first: the host sets it on every Worker
 * request and overwrites a client-supplied value, so it is the only header
 * here a client cannot forge. `x-forwarded-for` follows for local
 * development.
 */
import { createHash } from "node:crypto";
const DEFAULT_HEADER_NAMES = ["cf-connecting-ip", "x-forwarded-for"];
const DEFAULT_FALLBACK = "unknown";
/** Works against any Fetch-API-shaped `Request`/`NextRequest` (both expose
 * `.headers.get()`), so this has no framework dependency. */
export function extractCallerIp(req, opts = {}) {
    const headerNames = opts.headerNames ?? DEFAULT_HEADER_NAMES;
    const fallback = opts.fallback ?? DEFAULT_FALLBACK;
    for (const name of headerNames) {
        const header = req.headers.get(name);
        if (header === null)
            continue;
        // `indexOf` rather than `split(",")[0]?.trim()`. `split` always returns at
        // least one element, so that `?.` guarded a case no input could reach —
        // present only to satisfy noUncheckedIndexedAccess, and a surviving mutant
        // on it that no test could ever kill. Taking the head by index needs no
        // such apology.
        const comma = header.indexOf(",");
        const value = (comma === -1 ? header : header.slice(0, comma)).trim();
        if (value)
            return value;
    }
    return fallback;
}
/** sha256 hex digest, so a durable limiter never stores a raw IP. */
export function hashIp(ip) {
    return createHash("sha256").update(ip).digest("hex");
}

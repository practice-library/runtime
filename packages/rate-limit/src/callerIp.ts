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

export interface ExtractCallerIpOptions {
  /** Checked in order; the first present, non-empty value wins. Default is
   * `cf-connecting-ip` (set by the host on every Worker request, and
   * overwritten by the host so a client cannot forge it) then
   * `x-forwarded-for` for local development. See the module header for why
   * that order is a security property and not a preference. */
  headerNames?: string[];
  /** Returned when no header yields a value. Default "unknown".
   * Every caller that lands on the fallback shares ONE rate-limit bucket.
   * That is the honest behaviour for a limiter that cannot tell callers
   * apart, and it is why the header list above matters more than the window
   * sizes do. */
  fallback?: string;
}

const DEFAULT_HEADER_NAMES = ["cf-connecting-ip", "x-forwarded-for"];
const DEFAULT_FALLBACK = "unknown";

/** Works against any Fetch-API-shaped `Request`/`NextRequest` (both expose
 * `.headers.get()`), so this has no framework dependency. */
export function extractCallerIp(req: { headers: { get(name: string): string | null } }, opts: ExtractCallerIpOptions = {}): string {
  const headerNames = opts.headerNames ?? DEFAULT_HEADER_NAMES;
  const fallback = opts.fallback ?? DEFAULT_FALLBACK;
  for (const name of headerNames) {
    const header = req.headers.get(name);
    if (header === null) continue;
    // `indexOf` rather than `split(",")[0]?.trim()`. `split` always returns at
    // least one element, so that `?.` guarded a case no input could reach —
    // present only to satisfy noUncheckedIndexedAccess, and a surviving mutant
    // on it that no test could ever kill. Taking the head by index needs no
    // such apology.
    const comma = header.indexOf(",");
    const value = (comma === -1 ? header : header.slice(0, comma)).trim();
    if (value) return value;
  }
  return fallback;
}

/** sha256 hex digest, so a durable limiter never stores a raw IP. */
export function hashIp(ip: string): string {
  return createHash("sha256").update(ip).digest("hex");
}

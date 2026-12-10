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
 * An earlier default list was `["x-vercel-forwarded-for", "x-forwarded-for"]`.
 * The host documents that on a Worker — which runs BEFORE the proxy re-adds
 * it — `x-forwarded-for` is **absent**. Neither default header exists, so
 * `extractCallerIp` returned the literal fallback `"unknown"` for every honest
 * visitor, and `checkInMemoryRateLimit` bucketed the entire internet under one
 * key.
 *
 * Two consequences:
 *
 *  1. A login limiter of "20 attempts per 10 minutes **per IP**" behaves as
 *     20 attempts per 10 minutes **in total**. The twenty-first
 *     person to sign in was refused because of the twenty before them.
 *  2. Worse in the other direction: a caller who SENDS `x-forwarded-for` gets a
 *     bucket of their own, and can rotate it. The host cannot overwrite what
 *     it has not yet added at Worker time, so the one header the old default
 *     trusted was the one an attacker controlled — while the honest traffic it
 *     could not identify shared a single bucket.
 *
 * The default is now `cf-connecting-ip` FIRST. The host sets it on every
 * request that reaches a Worker and overwrites any client-supplied value, so it
 * is the only header here that is not attacker-controlled. `x-forwarded-for`
 * stays as a second entry for local development and other hosts, where
 * `cf-connecting-ip` is absent; on a Workers request the first always wins, so
 * the fallback is unreachable there rather than merely deprioritised.
 * `x-vercel-forwarded-for` is not in the default.
 */
import { createHash } from "node:crypto";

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

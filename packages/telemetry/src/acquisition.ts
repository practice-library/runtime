// The acquisition half of the event vocabulary: where a request came from, derived once.
// Split from `events.ts`, which re-exports every name here, so no import path changes.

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
 * DELIBERATELY COARSE: two values, not a bot taxonomy. The question this
 * exists to answer is "is the traffic on the front door real", and a field with
 * twenty values answers it worse than one with two.
 *
 * What counts as a crawler is the CALLER's decision, supplied as `isCrawler`, a
 * function that takes the lower-cased user-agent and says whether it is one.
 * This package carries no list of crawler names. With no test supplied it never
 * reports the crawler kind for a present user-agent: everything is counted as a
 * person, which is the honest default because a bot that hides is not
 * detectable here anyway.
 *
 * An absent user-agent is always the crawler kind. Every real browser sends
 * one, so a missing one is a script, and calling it a person would inflate
 * exactly the number this field protects.
 */
export function clientKindOf(
  userAgent: string | null | undefined,
  isCrawler?: (userAgent: string) => boolean,
): "human" | "bot" {
  const ua = (userAgent ?? "").toLowerCase();
  if (!ua) return "bot";
  return isCrawler?.(ua) ? "bot" : "human";
}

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
   * The edge's per-request geo. Absent off Workers, and off the edge.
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
 * a host service records a request from six places and a seventh that forgot one of
 * them would not fail anything — it would quietly write `null` and read as
 * "direct traffic from an unknown country", which is a wrong answer rather than
 * a missing one. `requestRecorder` in the host service binds this once per request so
 * a new call site cannot omit it at all. `isCrawler` is passed through to
 * `clientKindOf` unchanged.
 */
export function acquisitionOf(
  req: AcquisitionSource,
  selfHost: string,
  isCrawler?: (userAgent: string) => boolean,
): Acquisition {
  return {
    referrerHost: referrerHostOf(req.headers.get("referer"), selfHost),
    country: countryOf(req),
    clientKind: clientKindOf(req.headers.get("user-agent"), isCrawler),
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
 * `XX` (unknown) and `T1` (Tor) are the edge's own non-answers, and they are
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

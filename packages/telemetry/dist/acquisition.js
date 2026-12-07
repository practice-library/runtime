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
export function referrerHostOf(referer, selfHost) {
    // TWO EQUIVALENT MUTANTS LIVE IN THIS FUNCTION, DELIBERATELY UNSUPPRESSED
    // and they are equivalent for the same reason: three guards that
    // agree. Deleting the falsy check below sends `null`, `undefined` and `""`
    // into `new URL`, which throws on all three, and the catch returns null.
    // Emptying the catch's own `return null` leaves `host` unassigned, and the
    // `!host` guard at the bottom returns null. Both probed, not argued. Both
    // guards stay: each one is the honest statement of its own case, and a
    // reader should not have to trace two hops to learn that a missing Referer
    // is not an attribution.
    if (!referer)
        return null;
    let host;
    try {
        host = new URL(referer).host;
    }
    catch {
        // A malformed Referer is a header we did not write and cannot trust; it is
        // not an error worth surfacing, it is simply not an attribution.
        return null;
    }
    if (!host || host === selfHost)
        return null;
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
export function clientKindOf(userAgent) {
    const ua = (userAgent ?? "").toLowerCase();
    // Every real browser sends a user-agent. An absent one is a script, and
    // calling it a person inflates exactly the number this field protects.
    if (!ua)
        return "bot";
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
const CRAWLER = /bot|crawl|spider|slurp|headless|preview|monitor|curl|wget|python-|scan|facebookexternalhit|whatsapp|telegram|slack|twitter|linkedin|discord|embedly|quora link|skypeuripreview|vkshare|redditbot/;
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
export function acquisitionOf(req, selfHost) {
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
export function countryOf(req) {
    const cf = req.cf;
    const fromCf = typeof cf === "object" && cf !== null && typeof cf.country === "string"
        ? (cf.country)
        : null;
    // ONE EQUIVALENT MUTANT ON THE NEXT LINE: the `""` fallback can be
    // any string, because the length check below rejects everything that is not
    // exactly two characters. `""` is kept as the one that says "nothing here".
    const raw = (fromCf ?? req.headers.get("cf-ipcountry") ?? "").toUpperCase();
    if (raw.length !== 2 || raw === "XX" || raw === "T1")
        return null;
    return raw;
}

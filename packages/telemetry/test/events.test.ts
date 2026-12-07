import { describe, it, expect } from "vitest";
import {
  outcomeOf,
  requestEvent,
  jobEvent,
  clientKindOf,
  referrerHostOf,
  countryOf,
  acquisitionOf,
  MAX_DETAIL_BYTES,
} from "../src/events";
import { byteLength } from "../src/dataset";
import { REQUESTS, JOBS } from "../src/schemas";
import { toDataPoint } from "../src/sink";

/**
 * These assert the VALUE contract, which is the half slot order does
 * not cover.
 *
 * `dataset.test.ts` already proves a named field lands in the right slot. What
 * had no owner until now is what the value IS: `outcome` is declared a small
 * closed set in `schemas.ts`, and it was derived independently in three app
 * files. A drifted value is not a crash — every row still parses — it silently
 * splits or merges buckets in a dataset whose rows cannot be corrected.
 *
 * So the tests below go THROUGH `toDataPoint` where the point is the wire
 * shape, and assert the closed set directly where the point is the vocabulary.
 */

describe("outcomeOf — the closed set, asserted exhaustively at every boundary", () => {
  it.each([
    [200, "ok"],
    [204, "ok"],
    [302, "ok"],
    [399, "ok"],
    [400, "client"],
    [401, "client"],
    [403, "client"],
    [429, "client"],
    [499, "client"],
    [404, "notfound"],
    [405, "notfound"],
    [500, "error"],
    [503, "error"],
  ])("%i -> %s", (status, expected) => {
    expect(outcomeOf(status)).toBe(expected);
  });

  it("emits ONLY those four values across the whole plausible status range", () => {
    // The property that matters is closure, not any single mapping: a fifth
    // value appearing is what would create a group nobody queries.
    const seen = new Set<string>();
    for (let s = 100; s < 600; s++) seen.add(outcomeOf(s));
    expect([...seen].sort()).toEqual(["client", "error", "notfound", "ok"]);
  });

  it("keeps 404/405 APART from the rest of 4xx — the split that carries meaning", () => {
    expect(outcomeOf(404)).not.toBe(outcomeOf(403));
    expect(outcomeOf(405)).not.toBe(outcomeOf(400));
  });
});

describe("requestEvent", () => {
  it("puts the app in index1 and blob1, and derives the outcome from the status", () => {
    const { point } = toDataPoint(
      REQUESTS,
      requestEvent("shell", {
        route: "/enter/:tenantId",
        method: "GET",
        status: 500,
        startedAt: 1_000,
        now: () => 1_042,
      }),
    );
    expect(point.indexes).toEqual(["shell"]);
    // A service that reports no acquisition writes null for all three,
    // which is what every app but the shell does today and what every row
    // stored before that change reads back as.
    expect(point.blobs).toEqual(["shell", "/enter/:tenantId", "GET", "error", null, null, null, null]);
    expect(point.doubles).toEqual([500, 42, 0, 0, 0]);
  });

  it("writes a MISSING detail as null, not as an empty string", () => {
    // `toDataPoint`'s header: "" says the request had no detail, null says the
    // writer did not report one, and collapsing them loses the difference
    // exactly where somebody is working out whether instrumentation is missing.
    const { point } = toDataPoint(
      REQUESTS,
      requestEvent("education", { route: "/", method: "GET", status: 200, startedAt: Date.now() }),
    );
    expect(point.blobs![4]).toBeNull();
  });

  it("carries the phase timings when an app measures them", () => {
    const { point } = toDataPoint(
      REQUESTS,
      requestEvent("shell", {
        route: "/login",
        method: "POST",
        status: 200,
        startedAt: 0,
        now: () => 100,
        phases: { verify_ms: 7, jwks_ms: 3, memberships_ms: 11 },
      }),
    );
    // status, duration, then the three APPENDED doubles in declaration order.
    expect(point.doubles).toEqual([200, 100, 7, 3, 11]);
  });

  it("...and writes 0, never a fabricated number, when it does not", () => {
    const { point } = toDataPoint(
      REQUESTS,
      requestEvent("education", { route: "/", method: "GET", status: 200, startedAt: 0, now: () => 5 }),
    );
    expect(point.doubles!.slice(2)).toEqual([0, 0, 0]);
  });

  it("produces the SAME shape for two different apps — the drift this prevents", () => {
    const a = requestEvent("education", { route: "/x", method: "GET", status: 404, startedAt: 0, now: () => 1 });
    const b = requestEvent("shell", { route: "/x", method: "GET", status: 404, startedAt: 0, now: () => 1 });
    expect(Object.keys(a)).toEqual(Object.keys(b));
    expect(a.outcome).toBe(b.outcome);
  });
});

describe("jobEvent", () => {
  it("derives outcome and ok from ONE boolean, so they cannot disagree", () => {
    const { point } = toDataPoint(JOBS, jobEvent("agriculture", { job: "briefing", ok: false, detail: "boom" }));
    expect(point.blobs).toEqual(["agriculture", "briefing", "failed", "boom"]);
    // ok=0; duration and status default to 0 ("not measured").
    expect(point.doubles).toEqual([0, 0, 0]);
  });

  it("...and the success side agrees the same way", () => {
    const { point } = toDataPoint(JOBS, jobEvent("shell", { job: "/api/cron/briefing", ok: true, ms: 120, status: 200 }));
    expect(point.blobs).toEqual(["shell", "/api/cron/briefing", "ok", null]);
    expect(point.doubles).toEqual([1, 120, 200]);
  });

  it("agrees between the two apps that write this dataset", () => {
    // One writer records that a job RAN; the other's dispatcher
    // records that it was CALLED. Both land in `easyly_jobs`, and the whole
    // value of that is being able to compare them — which needs one vocabulary.
    const executed = jobEvent("agriculture", { job: "briefing", ok: true });
    const dispatched = jobEvent("shell", { job: "agriculture/api/cron/briefing", ok: true });
    expect(executed.outcome).toBe(dispatched.outcome);
    expect(executed.ok).toBe(dispatched.ok);
  });

  it("treats an explicit null detail and an omitted one alike", () => {
    expect(jobEvent("shell", { job: "j", ok: true, detail: null }).detail).toBeNull();
    expect(jobEvent("shell", { job: "j", ok: true }).detail).toBeNull();
  });
});

describe("acquisition, and what it deliberately does not record", () => {
  it("keeps only the referrer HOST, never the path or query", () => {
    // A full Referer carries the page somebody came FROM, which routinely holds
    // search terms, session ids and tokens. The host answers the acquisition
    // question completely and carries none of it.
    expect(referrerHostOf("https://www.google.com/search?q=secret+thing", "service.example.org"))
      .toBe("www.google.com");
  });

  it("drops a SAME-ORIGIN referrer, because internal navigation is not acquisition", () => {
    // Without this the top traffic source is always ourselves, and the field
    // answers nothing.
    expect(referrerHostOf("https://service.example.org/privacy", "service.example.org")).toBeNull();
  });

  it("returns null for absent or malformed referrers rather than guessing", () => {
    for (const bad of [null, undefined, "", "not a url", "://broken"]) {
      expect(referrerHostOf(bad, "service.example.org")).toBeNull();
    }
  });

  it.each([
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15", "human"],
    ["Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120.0", "human"],
    ["Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)", "bot"],
    // LINK-PREVIEW FETCHERS ARE BOTS. The first draft of the classifier called
    // these two people, and writing this table is what caught it: they fetch to
    // render a card, not because anybody is reading. One share can produce
    // several fetches and no visit — and 's Open Graph tag is precisely
    // what summons them, so counting them would have shown a visitor jump
    // caused entirely by our own change.
    ["WhatsApp/2.23 A", "bot"],
    ["facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)", "bot"],
    ["Slackbot-LinkExpanding 1.0", "bot"],
    ["Twitterbot/1.0", "bot"],
    ["curl/8.4.0", "bot"],
    ["python-requests/2.31.0", "bot"],
    ["Mozilla/5.0 HeadlessChrome/120.0", "bot"],
  ])("with an injected crawler test, classifies %s as %s", (ua, kind) => {
    // The package carries no crawler list: the caller supplies the test. Here it
    // flags exactly the user-agents this table calls bots.
    expect(clientKindOf(ua, (lower) => kind === "bot" && lower === ua.toLowerCase())).toBe(kind);
  });

  it("with no crawler test, a present user-agent is never the crawler kind", () => {
    for (const ua of ["Googlebot/2.1", "curl/8.4.0", "Mozilla/5.0 Chrome/120"]) {
      expect(clientKindOf(ua)).toBe("human");
    }
  });

  it("passes the lower-cased user-agent to the injected test", () => {
    const seen: string[] = [];
    clientKindOf("Mixed/Case UA", (ua) => (seen.push(ua), false));
    expect(seen).toEqual(["mixed/case ua"]);
  });

  it("does not call the injected test for an absent user-agent", () => {
    const test = () => {
      throw new Error("must not be called");
    };
    expect(clientKindOf(null, test)).toBe("bot");
    expect(clientKindOf("", test)).toBe("bot");
  });

  it("counts a request with NO user-agent as a bot", () => {
    // Every real browser sends one. An absent UA is a script, and calling it a
    // person would inflate exactly the number this field exists to protect.
    expect(clientKindOf(null)).toBe("bot");
    expect(clientKindOf("")).toBe("bot");
  });

  it("is coarse ON PURPOSE — two values, not a bot taxonomy", () => {
    // The question is "is the traffic on the front door real". A field with
    // twenty values answers it worse than one with two.
    const kinds = new Set(
      ["Googlebot", "curl/8", "Mozilla/5.0 Chrome/120", "bingbot", ""].map((ua) =>
        clientKindOf(ua, (lower) => lower.length < 10),
      ),
    );
    expect([...kinds].sort()).toEqual(["bot", "human"]);
  });
});

describe("country, and the host's two non-answers", () => {
  const headersOf = (h: Record<string, string>) => ({
    get: (name: string) => h[name.toLowerCase()] ?? null,
  });

  it("prefers request.cf over the header, because they are not the same guarantee", () => {
    // `cf` is populated by the runtime on every Workers request. `CF-IPCountry`
    // is a header — present only when the zone enables IP geolocation, and,
    // being a header, forgeable by a client hitting the Worker's workers.dev
    // address directly. The trusted source has to win where it exists.
    expect(countryOf({ headers: headersOf({ "cf-ipcountry": "US" }), cf: { country: "IN" } })).toBe("IN");
  });

  it("falls back to the header where cf is absent", () => {
    expect(countryOf({ headers: headersOf({ "cf-ipcountry": "in" }) })).toBe("IN");
  });

  it.each(["XX", "T1"])("normalises Cloudflare's %s to null rather than storing it", (code) => {
    // XX is "unknown" and T1 is Tor. A country column whose most common value
    // is the string "XX" invites somebody to plot it as a country.
    expect(countryOf({ headers: headersOf({}), cf: { country: code } })).toBeNull();
  });

  it("returns null off Cloudflare entirely, and for anything that is not a 2-letter code", () => {
    expect(countryOf({ headers: headersOf({}) })).toBeNull();
    expect(countryOf({ headers: headersOf({ "cf-ipcountry": "" }) })).toBeNull();
    expect(countryOf({ headers: headersOf({ "cf-ipcountry": "INDIA" }) })).toBeNull();
  });

  it("survives a cf that is present but not the shape it expects", () => {
    // `Request.cf` is a runtime-provided union this package deliberately types
    // as `unknown`; an outbound request's cf carries cache options and no geo.
    for (const cf of [null, undefined, {}, "IN", 7, { country: 91 }]) {
      expect(countryOf({ headers: headersOf({}), cf })).toBeNull();
    }
  });
});

describe("acquisitionOf derives all three from one request", () => {
  it("reads referrer, country and client kind together", () => {
    const req = {
      headers: {
        get: (name: string) =>
          ({
            referer: "https://t.co/abc123",
            "user-agent": "Mozilla/5.0 (iPhone) AppleWebKit/605.1.15",
          })[name.toLowerCase()] ?? null,
      },
      cf: { country: "IN" },
    };
    expect(acquisitionOf(req, "service.example.org")).toEqual({
      referrerHost: "t.co",
      country: "IN",
      clientKind: "human",
    });
  });

  it("passes an injected crawler test through to the client kind", () => {
    const req = {
      headers: { get: (name: string) => (name.toLowerCase() === "user-agent" ? "Some Fetcher/1.0" : null) },
    };
    expect(acquisitionOf(req, "service.example.org", (ua) => ua.startsWith("some fetcher")).clientKind).toBe("bot");
    expect(acquisitionOf(req, "service.example.org").clientKind).toBe("human");
  });

  it("gives a bare request three honest nulls-or-bot rather than throwing", () => {
    expect(acquisitionOf({ headers: { get: () => null } }, "service.example.org")).toEqual({
      referrerHost: null,
      country: null,
      clientKind: "bot",
    });
  });
});

describe("the detail cap that makes the appended slots reachable", () => {
  it("caps detail at MAX_DETAIL_BYTES so the tail slots cannot be starved", () => {
    // The blob budget is 16 KB spent LEFT TO RIGHT and the three acquisition
    // slots had to be appended AFTER `detail`, because slot order is permanent.
    // The cap is what makes starving them arithmetically impossible rather than
    // merely unlikely.
    const long = "x".repeat(5000);
    const ev = requestEvent("shell", {
      route: "/",
      method: "GET",
      status: 500,
      startedAt: Date.now(),
      detail: long,
      referrerHost: "t.co",
      country: "IN",
      clientKind: "human",
    });
    expect(byteLength(ev.detail ?? "")).toBeLessThanOrEqual(MAX_DETAIL_BYTES);
    // And the fields behind it still arrive, which is the whole point.
    expect([ev.referrer_host, ev.country, ev.client_kind]).toEqual(["t.co", "IN", "human"]);
  });

  it("never splits a multi-byte character when it truncates", () => {
    // The fleet serves Hindi and Punjabi surfaces; a cut landing mid-sequence
    // would put a replacement character into the stored value.
    const ev = requestEvent("shell", {
      route: "/",
      method: "GET",
      status: 500,
      startedAt: Date.now(),
      detail: "\u0928".repeat(1000),
    });
    expect(ev.detail).not.toContain("\uFFFD");
    expect(byteLength(ev.detail ?? "")).toBeLessThanOrEqual(MAX_DETAIL_BYTES);
  });

  it("leaves a short detail exactly as given", () => {
    const ev = requestEvent("shell", {
      route: "/",
      method: "GET",
      status: 404,
      startedAt: Date.now(),
      detail: "no route",
    });
    expect(ev.detail).toBe("no route");
  });
});

/**
 * The arms of the acquisition helpers that no test reached.
 */
describe("referrerHostOf's two refusals", () => {
  it("returns null for an absent, empty or null Referer", () => {
    // `if (!referer)`. All three reach a caller: no header at all, a header
    // present but empty, and an explicit null from `headers.get`.
    for (const v of [null, undefined, ""]) {
      expect(referrerHostOf(v, "service.example.org")).toBeNull();
    }
  });

  it("returns null for a MALFORMED Referer rather than throwing", () => {
    // The catch arm. A Referer is a header we did not write and cannot trust;
    // a `new URL` throw here would take down the request being measured.
    for (const bad of ["not a url", "http://", "///", "javascript:alert(1)x y"]) {
      expect(referrerHostOf(bad, "service.example.org")).toBeNull();
    }
  });

  it("still reads the host from a well-formed one", () => {
    expect(referrerHostOf("https://news.ycombinator.com/item?id=1", "service.example.org")).toBe(
      "news.ycombinator.com",
    );
  });
});

describe("countryOf when the request carries nothing", () => {
  const req = (headers: Record<string, string> = {}, cf?: unknown) => {
    const r = new Request("https://service.example.org/", { headers });
    if (cf !== undefined) Object.defineProperty(r, "cf", { value: cf });
    return r;
  };

  it("returns null when neither cf nor the header names a country", () => {
    // The `?? ""` fallback: without it `.toUpperCase()` is called on null.
    expect(countryOf(req())).toBeNull();
  });

  it("refuses the placeholder codes Cloudflare uses for unknown and Tor", () => {
    expect(countryOf(req({ "cf-ipcountry": "XX" }))).toBeNull();
    expect(countryOf(req({ "cf-ipcountry": "T1" }))).toBeNull();
  });

  it("refuses anything that is not two letters", () => {
    for (const v of ["I", "IND", ""]) expect(countryOf(req({ "cf-ipcountry": v }))).toBeNull();
  });

  it("upper-cases a lower-case header value", () => {
    expect(countryOf(req({ "cf-ipcountry": "in" }))).toBe("IN");
  });
});

describe("requestEvent's optional detail", () => {
  it("writes null — not the string 'undefined' — when there is no detail", () => {
    // `fields.detail === undefined ? null : truncateBytes(...)`. Without the
    // guard this truncates `undefined` into the literal text.
    const e = requestEvent("shell", { route: "/", method: "GET", status: 200, startedAt: Date.now() });
    expect(e.detail).toBeNull();
  });

  it("truncates a detail that is present and oversized", () => {
    const e = requestEvent("shell", {
      route: "/",
      method: "GET",
      status: 500,
      startedAt: Date.now(),
      detail: "x".repeat(MAX_DETAIL_BYTES + 50),
    });
    expect(byteLength(e.detail!)).toBeLessThanOrEqual(MAX_DETAIL_BYTES);
  });

  it("keeps an empty detail as an empty string, distinct from absent", () => {
    const e = requestEvent("shell", {
      route: "/",
      method: "GET",
      status: 200,
      startedAt: Date.now(),
      detail: "",
    });
    expect(e.detail).toBe("");
  });
});

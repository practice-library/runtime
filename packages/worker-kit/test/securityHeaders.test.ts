import { describe, expect, it } from "vitest";
import { SCRIPT_NONCE_HEADER, createScriptNonce, nonceAwareHeaders, readScriptNonce, securityHeaders, withSecurityHeaders } from "../src/securityHeaders";

/**
 * Held to 100% mutation, because every one of these is a defence a
 * browser applies on the page's behalf and a missing one is invisible until
 * somebody exploits it.
 */
const csp = (h: Record<string, string>) => h["content-security-policy"] ?? "";

describe("the headers that must always be there", () => {
  it("refuses framing two ways, because neither covers every browser", () => {
    const h = securityHeaders();
    expect(h["x-frame-options"]).toBe("DENY");
    expect(csp(h)).toContain("frame-ancestors 'none'");
  });

  it("stops MIME sniffing and trims the referrer", () => {
    const h = securityHeaders();
    expect(h["x-content-type-options"]).toBe("nosniff");
    expect(h["referrer-policy"]).toBe("strict-origin-when-cross-origin");
  });

  it("denies the three device permissions outright", () => {
    expect(securityHeaders()["permissions-policy"]).toBe("geolocation=(), camera=(), microphone=()");
  });

  it("locks down the directives an injected document would reach for", () => {
    const c = csp(securityHeaders());
    expect(c).toContain("object-src 'none'");
    expect(c).toContain("base-uri 'self'");
    expect(c).toContain("default-src 'self'");
  });

  it("names worker-src explicitly rather than trusting the fallback chain", () => {
    expect(csp(securityHeaders())).toContain("worker-src 'self'");
  });

  it("allows data: for images and fonts, which every service here inlines", () => {
    // Mutation found these three unasserted. Emptying `img-src` does not fail
    // open — it falls back to `default-src 'self'` and every `data:` image and
    // inlined font silently stops rendering. A CSP mistake that BREAKS the
    // page is still a mistake no test caught.
    const c = csp(securityHeaders());
    expect(c).toContain("img-src 'self' data:");
    expect(c).toContain("font-src 'self' data:");
  });

  it("names manifest-src, so an installed PWA keeps its manifest", () => {
    expect(csp(securityHeaders())).toContain("manifest-src 'self'");
  });
});

describe("script-src", () => {
  it("is 'self' alone by default — an inline script cannot run", () => {
    expect(csp(securityHeaders())).toContain("script-src 'self';");
    expect(csp(securityHeaders())).not.toContain("'unsafe-inline' 'unsafe-inline'");
  });

  it("admits ONE named inline script when a nonce is supplied, and nothing else", () => {
    // A nonce is not the old `allowInlineScript`. That option said
    // "every inline script executes", which includes one an HTML injection
    // wrote. This one says "the script carrying THIS value executes".
    const c = csp(securityHeaders({ scriptNonce: "AAAAAAAAAAAAAAAAAAAAAA==" }));
    expect(c).toContain("script-src 'self' 'nonce-AAAAAAAAAAAAAAAAAAAAAA=='");
  });

  it("NEVER emits 'unsafe-inline' in script-src, in any configuration", () => {
    // The directive is gone from this function entirely, and this is the
    // assertion that keeps it gone. A browser ignores `'unsafe-inline'` in a
    // directive that carries a nonce, so shipping both would be a header that
    // lies about its own fallback rather than one that has a fallback.
    for (const opts of [
      {},
      { scriptNonce: "AAAAAAAAAAAAAAAAAAAAAA==" },
      { connectSrc: ["https://x.test"], hstsMaxAge: 60 },
    ]) {
      const script = csp(securityHeaders(opts)).split("; ").find((d) => d.startsWith("script-src "));
      expect(script).not.toContain("'unsafe-inline'");
    }
  });

  it("never lets inline script in by default, whatever else is configured", () => {
    const c = csp(securityHeaders({ connectSrc: ["https://x.test"], hstsMaxAge: 60 }));
    expect(c).toContain("script-src 'self';");
  });

  it("keeps style-src's 'unsafe-inline' in both modes — a style attribute cannot execute", () => {
    for (const opts of [{}, { scriptNonce: "AAAAAAAAAAAAAAAAAAAAAA==" }]) {
      expect(csp(securityHeaders(opts))).toContain("style-src 'self' 'unsafe-inline'");
    }
  });
});

/**
 * The carrier that gets one response's nonce from the renderer to the
 * one place that writes its CSP, with no shared state in between.
 */
describe("the script-nonce carrier", () => {
  const nonce = () => createScriptNonce();

  it("reads back exactly what pageResponse put on the response", () => {
    const res = new Response("", { headers: { [SCRIPT_NONCE_HEADER]: "AAAAAAAAAAAAAAAAAAAAAA==" } });
    expect(readScriptNonce(res)).toBe("AAAAAAAAAAAAAAAAAAAAAA==");
  });

  it("answers undefined for a response carrying none — every API route and redirect", () => {
    expect(readScriptNonce(new Response(""))).toBeUndefined();
  });

  it("REFUSES a value that is not the shape it mints, rather than splicing it into the CSP", () => {
    // The value is interpolated into `script-src`. `withSecurityHeaders` is
    // applied to responses this package did not build — for example, to
    // whatever an OAuth provider returns — so a header arriving from
    // elsewhere must not be able to rewrite the policy meant to constrain it.
    for (const bad of ["x'; script-src *", "", "short", "AAAAAAAAAAAAAAAAAAAAAA", "../../etc"]) {
      const res = new Response("", { headers: { [SCRIPT_NONCE_HEADER]: bad } });
      expect(readScriptNonce(res)).toBeUndefined();
      expect(csp(securityHeaders({ scriptNonce: readScriptNonce(res) }))).toContain("script-src 'self';");
    }
  });

  it("STRIPS the carrier on the way out, on every response", async () => {
    // Both branches: one that carried a nonce and one that never did.
    const carried = withSecurityHeaders(
      new Response("", { headers: { [SCRIPT_NONCE_HEADER]: "AAAAAAAAAAAAAAAAAAAAAA==" } }),
      securityHeaders({ scriptNonce: "AAAAAAAAAAAAAAAAAAAAAA==" }),
    );
    expect(carried.headers.get(SCRIPT_NONCE_HEADER)).toBeNull();
    expect(carried.headers.get("content-security-policy")).toContain("'nonce-AAAAAAAAAAAAAAAAAAAAAA=='");

    const plain = withSecurityHeaders(new Response(""), securityHeaders());
    expect(plain.headers.get(SCRIPT_NONCE_HEADER)).toBeNull();
  });

  it("gives concurrent callers distinct values — there is no shared state to share", () => {
    // The naive fix is a module-scope `let`, and it fails HERE: with one
    // variable behind these calls every value in the set would be identical.
    const values = new Set(Array.from({ length: 500 }, nonce));
    expect(values.size).toBe(500);
  });
});

describe("connect-src", () => {
  it("is 'self' alone when nothing else is declared", () => {
    expect(csp(securityHeaders())).toContain("connect-src 'self';");
  });

  it("appends declared origins AFTER 'self', never replacing it", () => {
    // Dropping 'self' would break every same-origin fetch the service makes, and
    // it would do so only in a browser — no test that stubs fetch would see it.
    const c = csp(securityHeaders({ connectSrc: ["https://*.database.co"] }));
    expect(c).toContain("connect-src 'self' https://*.database.co");
  });

  it("takes more than one origin", () => {
    const c = csp(securityHeaders({ connectSrc: ["https://a.test", "https://b.test"] }));
    expect(c).toContain("connect-src 'self' https://a.test https://b.test");
  });

  it("treats an empty list as none", () => {
    expect(csp(securityHeaders({ connectSrc: [] }))).toContain("connect-src 'self';");
  });
});

describe("HSTS", () => {
  it("defaults to a year, which is what every scanner looks for", () => {
    expect(securityHeaders()["strict-transport-security"]).toBe("max-age=31536000");
  });

  it("adds includeSubDomains only when asked — it commits every future subdomain", () => {
    expect(securityHeaders({ hstsIncludeSubDomains: true })["strict-transport-security"]).toBe(
      "max-age=31536000; includeSubDomains",
    );
  });

  it("honours a custom lifetime", () => {
    expect(securityHeaders({ hstsMaxAge: 60 })["strict-transport-security"]).toBe("max-age=60");
  });

  it("omits the header entirely at 0, rather than sending max-age=0", () => {
    // `max-age=0` is not "no opinion" — it actively tells a browser to FORGET
    // an existing HSTS entry, which is the opposite of omitting the header.
    expect(securityHeaders({ hstsMaxAge: 0 })["strict-transport-security"]).toBeUndefined();
  });

  it("never carries `preload`, which is close to irreversible", () => {
    for (const opts of [{}, { hstsIncludeSubDomains: true }, { hstsMaxAge: 99 }]) {
      expect(securityHeaders(opts)["strict-transport-security"] ?? "").not.toContain("preload");
    }
  });
});

describe("withSecurityHeaders", () => {
  it("puts every header on the response", async () => {
    const res = withSecurityHeaders(new Response("hi"), securityHeaders());
    expect(res.headers.get("x-frame-options")).toBe("DENY");
    expect(res.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
    expect(await res.text()).toBe("hi");
  });

  it("keeps the status, status text and body intact", async () => {
    const res = withSecurityHeaders(new Response("nope", { status: 404, statusText: "Not Found" }), securityHeaders());
    expect(res.status).toBe(404);
    expect(res.statusText).toBe("Not Found");
    expect(await res.text()).toBe("nope");
  });

  it("preserves headers the handler already set", async () => {
    const res = withSecurityHeaders(
      new Response("", { headers: { "set-cookie": "a=b", "content-type": "text/html" } }),
      securityHeaders(),
    );
    expect(res.headers.get("set-cookie")).toBe("a=b");
    expect(res.headers.get("content-type")).toBe("text/html");
  });

  it("OVERRIDES a handler's own CSP rather than appending a second one", async () => {
    // Two CSP headers are not additive — a browser enforces BOTH, intersecting
    // them into something neither side intended. `set` is the whole point.
    const res = withSecurityHeaders(
      new Response("", { headers: { "content-security-policy": "default-src *" } }),
      securityHeaders(),
    );
    expect(res.headers.get("content-security-policy")).toContain("default-src 'self'");
    expect(res.headers.get("content-security-policy")).not.toContain("default-src *");
  });

  it("works on a response whose headers are immutable", async () => {
    // An asset binding's response, or anything from `fetch`, has immutable
    // headers — mutating rather than rebuilding throws at runtime.
    const immutable = Response.redirect("https://example.test/", 302);
    expect(() => withSecurityHeaders(immutable, securityHeaders())).not.toThrow();
  });
});

describe("the carrier header never reaches a client", () => {
  // `withSecurityHeaders` deletes `x-script-nonce` unconditionally. That
  // delete is load-bearing and was untested, which is the same shape as an
  // untested `if (error) throw`: indistinguishable from a missing one. Removing
  // it would ship an internal transport detail on every response, and — worse
  // than untidy — it would make the mechanism look like two sources of truth to
  // the next reader, who might then trust the header instead of the CSP.
  //
  // Not a secret: the nonce is public by construction, quoted in the document
  // and named in the policy. This pins the plumbing, not a confidentiality
  // claim, and says so rather than overstating what it guards.
  it("is stripped even when the response carries one", () => {
    const res = new Response("<html></html>", {
      headers: { [SCRIPT_NONCE_HEADER]: "AAAAAAAAAAAAAAAAAAAAAA==" },
    });
    const out = withSecurityHeaders(res, securityHeaders());
    expect(out.headers.get(SCRIPT_NONCE_HEADER)).toBeNull();
  });

  it("...and when it does not, which must not throw", () => {
    const out = withSecurityHeaders(new Response("x"), securityHeaders());
    expect(out.headers.get(SCRIPT_NONCE_HEADER)).toBeNull();
    expect(out.status).toBe(200);
  });

  it("the nonce still reaches the POLICY, which is the half that matters", () => {
    const nonce = "AAAAAAAAAAAAAAAAAAAAAA==";
    const out = withSecurityHeaders(
      new Response("x", { headers: { [SCRIPT_NONCE_HEADER]: nonce } }),
      securityHeaders({ scriptNonce: nonce }),
    );
    const csp = out.headers.get("content-security-policy") ?? "";
    // Assert on the DIRECTIVE, not on the whole policy. A substring check for
    // `'unsafe-inline'` matches `style-src`, which legitimately keeps it — the
    // first version of this test did exactly that and failed against correct
    // code. A green version of that test would have been worse than none: it
    // would have "proved" script-src was clean by reading a different line.
    const scriptSrc = csp.split("; ").find((d) => d.startsWith("script-src ")) ?? "";
    expect(scriptSrc).toBe(`script-src 'self' 'nonce-${nonce}'`);
    expect(scriptSrc).not.toContain("'unsafe-inline'");
    // ...and the directive that DOES keep it still does, so this is a
    // narrowing of script-src rather than a blanket change.
    expect(csp).toContain("style-src 'self' 'unsafe-inline'");
  });
});

/**
 * The `script-src` directive alone. Scoped on purpose: `style-src` legitimately
 * carries `'unsafe-inline'` in every service, so a whole-policy assertion about
 * inline script would pass for the wrong reason.
 */
const scriptSrc = (csp: string): string =>
  (csp.split("; ").find((d) => d.startsWith("script-src ")) ?? "").slice("script-src ".length);

describe("nonceAwareHeaders", () => {
  const nonced = (n: string) => {
    const r = new Response("<script nonce>", { headers: { "content-type": "text/html" } });
    r.headers.set(SCRIPT_NONCE_HEADER, n);
    return r;
  };

  it("serves the tighter policy when a response carries no nonce", () => {
    const out = nonceAwareHeaders()(new Response("x"));
    expect(out.headers.get("content-security-policy")).toContain("script-src 'self';");
  });

  it("adds the matching nonce when the response carries one", () => {
    // Minted rather than typed: a literal would have to guess the shape
    // `readScriptNonce` accepts, and this proves the mint/read pair agree.
    const n = createScriptNonce();
    const out = nonceAwareHeaders()(nonced(n));
    expect(out.headers.get("content-security-policy")).toContain(`script-src 'self' 'nonce-${n}'`);
  });

  it("NEVER widens to 'unsafe-inline', in either branch", () => {
    for (const res of [new Response("x"), nonced(createScriptNonce())]) {
      const csp = nonceAwareHeaders()(res).headers.get("content-security-policy") ?? "";
      const script = scriptSrc(csp);
      expect(script).not.toBe("");
      expect(script).not.toContain("unsafe-inline");
    }
  });

  it("carries the caller's options into BOTH branches — the drift this replaces", () => {
    // Hand-written versions named their options twice: once for the
    // frozen default, once inside the nonce branch. An option added to one and
    // not the other gave mounted responses a different policy from unmounted
    // ones, silently. Here the options are named once, so this test can assert
    // both branches agree on everything except the nonce.
    const opts = { connectSrc: ["https://*.database.co"], hstsMaxAge: 1234 };
    const wrap = nonceAwareHeaders(opts);
    const plain = wrap(new Response("x"));
    const withNonce = wrap(nonced(createScriptNonce()));
    for (const h of ["connect-src", "frame-ancestors", "object-src", "base-uri"]) {
      const a = (plain.headers.get("content-security-policy") ?? "").split("; ").find((d) => d.startsWith(h));
      const b = (withNonce.headers.get("content-security-policy") ?? "").split("; ").find((d) => d.startsWith(h));
      expect(a).toBe(b);
    }
    expect(plain.headers.get("strict-transport-security")).toBe(
      withNonce.headers.get("strict-transport-security"),
    );
    expect(plain.headers.get("content-security-policy")).toContain("https://*.database.co");
    expect(plain.headers.get("strict-transport-security")).toContain("max-age=1234");
  });

  it("strips the internal nonce carrier so it can never reach a client", () => {
    expect(nonceAwareHeaders()(nonced(createScriptNonce())).headers.get(SCRIPT_NONCE_HEADER)).toBe(null);
  });

  it("refuses an attacker-shaped nonce rather than interpolating it into the policy", () => {
    // The value goes straight into the CSP, so a response that arrived carrying
    // a hostile header must not rewrite the policy meant to constrain it.
    const out = nonceAwareHeaders()(nonced("abc' 'unsafe-inline"));
    const csp = out.headers.get("content-security-policy") ?? "";
    // Scoped to script-src: `style-src` legitimately carries 'unsafe-inline'
    // in every service, so a whole-policy assertion would pass for the wrong reason.
    const script = scriptSrc(csp);
    expect(script).toBe("'self'");
    expect(script).not.toContain("unsafe-inline");
  });

  it("preserves the body and status of the response it wraps", async () => {
    const res = new Response("hello", { status: 418, statusText: "teapot" });
    const out = nonceAwareHeaders()(res);
    expect(out.status).toBe(418);
    expect(await out.text()).toBe("hello");
  });
});

/**
 * The ANCHORS on the nonce validator, which nothing tested.
 *
 * Surfaced by mutation: dropping `^` or `$` from `NONCE_PATTERN` killed no test.
 * The pattern's own comment names the attack it exists to stop — a response
 * arriving with `x-script-nonce: x'; script-src *` must not REWRITE the
 * policy meant to tighten it — and the existing tests only ever fed values that
 * fail the CHARACTER CLASS, which a missing anchor does not affect. A validator
 * whose anchors are untested is a validator that can be widened silently.
 */
describe("readScriptNonce — the anchors", () => {
  const carry = (v: string) => {
    const r = new Response("x");
    r.headers.set(SCRIPT_NONCE_HEADER, v);
    return r;
  };

  it("rejects a valid nonce with anything PREFIXED — the `^` anchor", () => {
    const good = createScriptNonce();
    expect(readScriptNonce(carry(good))).toBe(good);
    expect(readScriptNonce(carry(`AA${good}`))).toBeUndefined();
    // A LEADING SPACE IS NOT A BYPASS, and not because of this validator:
    // `Headers.set` strips leading and trailing whitespace per the Fetch spec,
    // so the padded value never reaches the pattern. Asserted rather than left
    // out, so the next reader knows the anchor is not what handles this case.
    expect(carry(` ${good}`).headers.get(SCRIPT_NONCE_HEADER)).toBe(good);
    expect(readScriptNonce(carry(` ${good}`))).toBe(good);
  });

  it("rejects a valid nonce with anything SUFFIXED — the `$` anchor, and this is the injection", () => {
    // Without `$`, this value passes and lands verbatim inside `script-src`,
    // turning the policy into `'self' 'nonce-…==' 'unsafe-inline'`.
    const good = createScriptNonce();
    expect(readScriptNonce(carry(`${good}' 'unsafe-inline`))).toBeUndefined();
    expect(readScriptNonce(carry(`${good}AAAA`))).toBeUndefined();
  });

  it("and the CSP it feeds stays tight when such a value arrives", () => {
    const good = createScriptNonce();
    const out = nonceAwareHeaders()(carry(`${good}' 'unsafe-inline`));
    expect(scriptSrc(out.headers.get("content-security-policy") ?? "")).toBe("'self'");
  });

  it("returns undefined when the header is absent, not the null the header API gives", () => {
    expect(readScriptNonce(new Response("x"))).toBeUndefined();
  });
});

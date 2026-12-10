import { describe, it, expect, vi } from "vitest";
import { esc, html, raw, json, redirect, page, pageResponse, htmlResponse } from "../src/html";
import { SCRIPT_NONCE_HEADER, createScriptNonce } from "../src/securityHeaders";

/**
 * The escaping contract.
 *
 * JSX escaped by default. Template literals do not, and that is the single
 * real risk this rewrite introduced. So the tag is the mitigation: `html` is
 * the ONLY way markup is built in this service, it escapes every interpolation,
 * and the opt-out has to be spelled `raw()` where a reviewer and a grep can
 * both see it.
 *
 * These tests exist so that contract cannot rot quietly.
 */
describe("esc", () => {
  it("escapes the five characters that matter", () => {
    expect(esc(`<a href="x">&'`)).toBe("&lt;a href=&quot;x&quot;&gt;&amp;&#39;");
  });

  it("renders null and undefined as nothing, not as the words", () => {
    expect(esc(null)).toBe("");
    expect(esc(undefined)).toBe("");
  });
});

describe("html", () => {
  it("ESCAPES an interpolated value — the whole point", () => {
    const evil = '"><script>alert(1)</script>';
    const out = html`<p>${evil}</p>`.value;
    expect(out).not.toContain("<script>");
    expect(out).toContain("&lt;script&gt;");
  });

  it("escapes a scope name, which is the realistic vector", () => {
    // Branding comes from the database. A scope called `<img onerror=...>`
    // must render as text, not as an element.
    const out = html`<b>${'<img src=x onerror=alert(1)>'}</b>`.value;
    expect(out).toBe("<b>&lt;img src=x onerror=alert(1)&gt;</b>");
  });

  it("passes `raw` through untouched, and only `raw`", () => {
    expect(html`${raw("<hr>")}`.value).toBe("<hr>");
    expect(html`${"<hr>"}`.value).toBe("&lt;hr&gt;");
  });

  it("escapes every element of an interpolated array", () => {
    expect(html`${["<a>", "<b>"]}`.value).toBe("&lt;a&gt;&lt;b&gt;");
  });

  it("renders nested html() results as markup, since they are already escaped", () => {
    const inner = html`<i>${"<x>"}</i>`;
    expect(html`<p>${inner}</p>`.value).toBe("<p><i>&lt;x&gt;</i></p>");
  });

  it("drops false and nullish so a conditional branch renders nothing", () => {
    expect(html`${false}${null}${undefined}`.value).toBe("");
  });
});

const PRELUDE = raw('<link rel="icon" href="data:,">');

describe("page", () => {
  it("always writes the caller's prelude, so no page can forget it", () => {
    const out = page({ title: "T", prelude: PRELUDE, body: html`<p>hi</p>` });
    expect(out).toContain('<link rel="icon" href="data:,">');
    expect(out.startsWith("<!doctype html>")).toBe(true);
  });

  it("escapes the title", () => {
    expect(page({ title: "<x>", prelude: PRELUDE, body: html`` })).toContain("<title>&lt;x&gt;</title>");
  });
});

describe("responses", () => {
  it("json sets the content type and serialises", async () => {
    const res = json({ a: 1 }, { status: 201 });
    expect(res.status).toBe(201);
    expect(res.headers.get("content-type")).toContain("application/json");
    expect(await res.json()).toEqual({ a: 1 });
  });

  it("redirect is 303, not 302 — a form POST must become a GET", () => {
    const res = redirect("/directory");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/directory");
  });

  it("redirect carries extra headers, which is how the session cookie is set", () => {
    const res = redirect("/directory", { headers: { "set-cookie": "a=b" } });
    expect(res.headers.get("set-cookie")).toBe("a=b");
  });
});

/**
 * Added when worker-kit was measured for mutation for the first time (58.71%
 * overall, and this file 72.73%). Everything below kills a mutant that lived
 * because the escaping contract was tested and the DOCUMENT around it was not.
 */
describe("the document shell", () => {
  it("emits a complete, well-formed document — not just the body it was handed", () => {
    // Every one of these string fragments survived a mutation to "" because
    // nothing asserted the skeleton. A page that loses `</body></html>` still
    // renders in a browser, which is exactly why it needs a test.
    const out = page({ title: "T", prelude: PRELUDE, body: html`<p>hi</p>` });
    expect(out.startsWith("<!doctype html><html lang=\"en\"><head><link rel=\"icon\" href=\"data:,\">")).toBe(true);
    expect(out).toContain("<title>T</title>");
    expect(out).toContain("<body><p>hi</p>");
    expect(out.endsWith("</body></html>")).toBe(true);
  });

  it("closes <head> before opening <body>", () => {
    // `</head>` mutated to "" and survived: a browser's parser infers the
    // boundary, so the page still renders and every other assertion here still
    // passes — while anything that reads the head as a region (a verification
    // crawler, an extractor slicing on the tag) now sees the whole document.
    const out = page({ title: "T", prelude: PRELUDE, body: html`<p>hi</p>` });
    expect(out).toContain("</head>");
    expect(out.indexOf("</head>")).toBeLessThan(out.indexOf("<body>"));
    expect(out.indexOf("<title>")).toBeLessThan(out.indexOf("</head>"));
  });

  it("puts NOTHING between the stylesheet and </head> when no head was given", () => {
    // Mutation testing found this one alive: the `head` option had no
    // test for its ABSENT branch, so a mutant emitting arbitrary text there
    // survived — injecting content into the head of every page in the network
    // that does not pass one.
    const out = page({ title: "T", prelude: PRELUDE, body: html`` });
    expect(out.slice(out.indexOf("</style>") + "</style>".length, out.indexOf("</head>"))).toBe("");
  });

  it("...and puts the head fragment exactly there when one IS given", () => {
    const out = page({ title: "T", prelude: PRELUDE, body: html``, head: raw('<base href="y">') });
    expect(out.slice(out.indexOf("</style>") + "</style>".length, out.indexOf("</head>"))).toBe(
      '<base href="y">',
    );
  });

  it("carries a real stylesheet rather than an empty <style>", () => {
    const out = page({ title: "T", prelude: PRELUDE, body: html`` });
    const style = out.slice(out.indexOf("<style>") + 7, out.indexOf("</style>"));
    expect(style.trim().length).toBeGreaterThan(0);
    expect(style).toContain("box-sizing");
    expect(style).toContain("font-family");
  });

  it("escapes the title — it is the one interpolation that does not go through html``", () => {
    expect(page({ title: '</title><script>x</script>', prelude: PRELUDE, body: html`` })).not.toContain("<script>x");
  });

  it("includes a script ONLY when given one, and emits NOTHING in its place otherwise", () => {
    const N = "AAAAAAAAAAAAAAAAAAAAAA==";
    expect(page({ title: "T", prelude: PRELUDE, body: html``, script: "go()", nonce: N })).toContain(
      `<script nonce="${N}">go()</script>`,
    );

    // Asserting the absence of "<script>" is not enough, and a surviving
    // mutant proved it: replacing the ternary's empty branch with arbitrary
    // text leaves no script tag and still injects that text into every page.
    // The scriptless document is therefore pinned WHOLE.
    const withScript = page({ title: "T", prelude: PRELUDE, body: html`<p>hi</p>`, script: "go()", nonce: N });
    const without = page({ title: "T", prelude: PRELUDE, body: html`<p>hi</p>` });
    expect(withScript.replace(`<script nonce="${N}">go()</script>`, "")).toBe(without);

    // An empty string is not a script: emitting <script></script> for it would
    // be a tag nobody asked for.
    expect(page({ title: "T", prelude: PRELUDE, body: html``, script: "" })).toBe(page({ title: "T", prelude: PRELUDE, body: html`` }));
  });
});

/**
 * The nonce, from the rendering side.
 *
 * The mechanism it replaces is `script-src 'self' 'unsafe-inline'`, under which
 * any inline script executes — including one an HTML injection wrote, which on
 * a page that asks for secrets is a theft vector rather than a defacement.
 */
describe("the per-request script nonce", () => {
  it("REFUSES to render a script with no nonce, rather than rendering a dead one", () => {
    // Without `'unsafe-inline'`, a `<script>` with no nonce does not fail — it
    // is silently ignored, and the page looks right while doing nothing. A
    // throw at render is the only version of that a test or a log can see.
    expect(() => page({ title: "T", prelude: PRELUDE, body: html``, script: "go()" })).toThrow(/requires `nonce`/);
  });

  it("escapes the nonce into the attribute rather than concatenating it raw", () => {
    const out = page({ title: "T", prelude: PRELUDE, body: html``, script: "go()", nonce: '"><img src=x>' });
    expect(out).not.toContain('"><img src=x>');
    expect(out).toContain("&quot;&gt;&lt;img");
  });

  it("mints 128 bits of CSPRNG, base64, on every response that carries a script", () => {
    const nonce = createScriptNonce();
    // 16 bytes -> 22 base64 characters plus "==". Anything shorter is fewer
    // than the 128 bits CSP3 asks for.
    expect(nonce).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    expect(atob(nonce)).toHaveLength(16);
  });

  it("never repeats — a reused nonce is a nonce an attacker can plan around", () => {
    const seen = new Set(Array.from({ length: 2000 }, () => createScriptNonce()));
    expect(seen.size).toBe(2000);
  });

  it("draws from crypto.getRandomValues, not Math.random", () => {
    // Math.random is seeded per isolate and predictable from prior outputs, so
    // one visitor could compute the next visitor's nonce. This asserts the
    // SOURCE rather than the distribution, because a distribution test passes
    // for Math.random too.
    const spy = vi.spyOn(globalThis.crypto, "getRandomValues");
    const random = vi.spyOn(Math, "random");
    createScriptNonce();
    expect(spy).toHaveBeenCalledOnce();
    expect(random).not.toHaveBeenCalled();
    spy.mockRestore();
    random.mockRestore();
  });

  it("pageResponse puts the SAME value on the tag and on the carrier header", async () => {
    const res = pageResponse({ title: "T", prelude: PRELUDE, body: html``, script: "go()" });
    const carried = res.headers.get(SCRIPT_NONCE_HEADER) ?? "";
    expect(carried).toMatch(/^[A-Za-z0-9+/]{22}==$/);
    // The whole mechanism in one assertion: the header describes the document
    // it was built with, because ONE call produced both.
    expect(await res.text()).toContain(`<script nonce="${carried}">go()</script>`);
  });

  it("pageResponse carries NO nonce for a page with no script", async () => {
    // The tightest script-src there is. Nothing has to opt in to it.
    const res = pageResponse({ title: "T", prelude: PRELUDE, body: html`<p>hi</p>` });
    expect(res.headers.get(SCRIPT_NONCE_HEADER)).toBeNull();
    expect(await res.text()).not.toContain("<script");
  });

  it("pageResponse keeps the status and content type htmlResponse would give", async () => {
    const res = pageResponse({ title: "T", prelude: PRELUDE, body: html`` }, { status: 404 });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("gives two CONCURRENT renders different nonces, each matching its own body", async () => {
    // This is the test that fails under the naive fix — a module-scope
    // `let nonce` written by whichever render ran last. Both documents would
    // then quote the same value, and one of them would quote a nonce that is
    // not in its own response's header.
    const [a, b] = await Promise.all([
      Promise.resolve(pageResponse({ title: "A", prelude: PRELUDE, body: html`<p>a</p>`, script: "a()" })),
      Promise.resolve(pageResponse({ title: "B", prelude: PRELUDE, body: html`<p>b</p>`, script: "b()" })),
    ]);
    const na = a.headers.get(SCRIPT_NONCE_HEADER) ?? "";
    const nb = b.headers.get(SCRIPT_NONCE_HEADER) ?? "";
    expect(na).not.toBe(nb);
    expect(await a.text()).toContain(`<script nonce="${na}">a()</script>`);
    expect(await b.text()).toContain(`<script nonce="${nb}">b()</script>`);
  });
});

describe("responses", () => {
  it("htmlResponse defaults to HTML with a charset, and defaults to 200", async () => {
    const res = htmlResponse("<p>hi</p>");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expect(await res.text()).toBe("<p>hi</p>");
  });

  it("htmlResponse takes a status from init, and lets init OVERRIDE the content type", async () => {
    // The spread order is the contract: `...init` first, then headers merged
    // with the caller's on top. A mutant swapping it would silently pin every
    // response to text/html.
    const res = htmlResponse("x", { status: 404, headers: { "content-type": "text/plain" } });
    expect(res.status).toBe(404);
    expect(res.headers.get("content-type")).toBe("text/plain");
  });

  // The override test above passed while the contract it
  // asserts was FALSE for two of the three legal spellings: header names are
  // case-insensitive per RFC 9110, a plain object treats `Content-Type` and
  // `content-type` as two keys, and `new Response` APPENDS duplicates rather
  // than overwriting. A caller using the capitalised form got
  // "text/html; charset=utf-8, text/plain" — malformed, and served as-is.
  // `mergeHeaders` normalises through `Headers`; these pin it.
  it.each(["content-type", "Content-Type", "CONTENT-TYPE"])(
    "htmlResponse lets init override the content type however it is spelled (%s)",
    (name) => {
      const res = htmlResponse("x", { headers: { [name]: "text/plain" } });
      expect(res.headers.get("content-type")).toBe("text/plain");
    }
  );

  it.each(["content-type", "Content-Type", "CONTENT-TYPE"])(
    "json lets init override the content type however it is spelled (%s)",
    (name) => {
      const res = json({}, { headers: { [name]: "text/plain" } });
      expect(res.headers.get("content-type")).toBe("text/plain");
    }
  );

  // `redirect` merged `location` the same way and had the same defect: a
  // caller spelling it `Location` got "to, elsewhere" and the browser followed
  // neither.
  it("redirect lets init override the location whatever the case", () => {
    const res = redirect("/a", { headers: { Location: "/b" } });
    expect(res.headers.get("location")).toBe("/b");
  });

  it("htmlResponse keeps EXTRA headers from init alongside its own", () => {
    const res = htmlResponse("x", { headers: { "x-trace": "abc" } });
    expect(res.headers.get("x-trace")).toBe("abc");
    expect(res.headers.get("content-type")).toBe("text/html; charset=utf-8");
  });

  it("json serialises the body and declares JSON", async () => {
    const res = json({ ok: true, n: 1 });
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
    expect(await res.json()).toEqual({ ok: true, n: 1 });
  });

  it("json keeps init headers and status", () => {
    const res = json({ error: "no" }, { status: 401, headers: { "x-trace": "t" } });
    expect(res.status).toBe(401);
    expect(res.headers.get("x-trace")).toBe("t");
    expect(res.headers.get("content-type")).toBe("application/json; charset=utf-8");
  });

  it("redirect is 303 with a location and an empty body", async () => {
    const res = redirect("/next");
    expect(res.status).toBe(303);
    expect(res.headers.get("location")).toBe("/next");
    expect(await res.text()).toBe("");
  });

  it("redirect keeps init headers, and its 303 outranks a status in init", () => {
    // `status: 303` sits AFTER `...init` on purpose: a redirect that is not a
    // redirect is not a thing this utility should be able to produce.
    const res = redirect("/next", { headers: { "set-cookie": "a=b" }, status: 200 });
    expect(res.status).toBe(303);
    expect(res.headers.get("set-cookie")).toBe("a=b");
  });
});

describe("interpolation, the cases the escaping tests did not reach", () => {
  it("renders false as nothing, so `cond && html``` works", () => {
    expect(html`a${false}b`.value).toBe("ab");
  });

  it("renders null and undefined as nothing, through esc's own nullish handling", () => {
    expect(html`a${null}b`.value).toBe("ab");
    expect(html`a${undefined}b`.value).toBe("ab");
  });

  it("renders 0 and the empty string, which are values and not absences", () => {
    // The guard is `=== false`, not falsiness, for exactly this: a count of 0
    // must appear on the page.
    expect(html`n=${0}`.value).toBe("n=0");
    expect(html`s=${""}`.value).toBe("s=");
  });

  it("renders true as its own text — only false is a rendering instruction", () => {
    expect(html`${true}`.value).toBe("true");
  });

  it("handles a template with no interpolations at all", () => {
    expect(html`plain`.value).toBe("plain");
    expect(html``.value).toBe("");
  });

  it("keeps EVERY literal segment, including the trailing one", () => {
    // The old hand-rolled loop appended `strings[i + 1] ?? ""`; a mutant on
    // that fallback could not be seen without asserting the whole string.
    expect(html`a${1}b${2}c`.value).toBe("a1b2c");
  });

  it("escapes an array's plain entries and passes its Raw entries through", () => {
    expect(html`${["<a>", raw("<b>")]}`.value).toBe("&lt;a&gt;<b>");
    expect(html`${[]}`.value).toBe("");
  });
});

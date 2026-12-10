import { describe, it, expect } from "vitest";
import { Router } from "../src/router";

/**
 * The router that replaced Next's file-system routing.
 *
 * Routing is an authorization-adjacent surface: a path that matches the wrong
 * handler, or a param that decodes to something unexpected, reaches code with
 * the wrong assumptions. Eleven paths is few enough to test exhaustively, so
 * they are.
 */
const ok = (name: string) => () => new Response(name);
const req = (method: string) => new Request("https://x.test/", { method });

function build() {
  return new Router<unknown>()
    .get("/", ok("home"))
    .get("/login", ok("login"))
    .post("/api/auth/login", ok("submit"))
    .get("/open/:code", ok("open"))
    .get("/enter/:tenantId", ok("enter"))
    .get("/enter/:tenantId/as/:appUserId", ok("enterAs"));
}

const match = (method: string, path: string) =>
  build().match(req(method), new URL(`https://x.test${path}`));

describe("Router", () => {
  it("matches a static path", () => {
    expect(match("GET", "/login")).not.toBeNull();
  });

  it("matches the root", () => {
    expect(match("GET", "/")).not.toBeNull();
  });

  it("extracts params", () => {
    const m = match("GET", "/enter/t-1/as/u-2");
    expect(m).not.toBeNull();
    expect(m !== 405 && m !== null && m.params).toEqual({ tenantId: "t-1", appUserId: "u-2" });
  });

  it("does NOT let a two-segment path match a three-segment route", () => {
    // The dangerous failure: /enter/:tenantId swallowing /enter/x/as/y, or
    // vice versa, would run one page's authorization for another page's URL.
    const m = match("GET", "/enter/t-1");
    expect(m !== 405 && m !== null && m.params).toEqual({ tenantId: "t-1" });
  });

  it("returns null for an unknown path", () => {
    expect(match("GET", "/nope")).toBeNull();
  });

  it("returns 405 — not 404 — for a known path with the wrong method", () => {
    // Different facts. A 404 on a POST sends whoever is debugging it looking
    // for a route that exists.
    expect(match("GET", "/api/auth/login")).toBe(405);
    expect(match("POST", "/login")).toBe(405);
  });

  it("percent-decodes a param", () => {
    const m = match("GET", "/open/a%20b");
    expect(m !== 405 && m !== null && m.params.code).toBe("a b");
  });

  it("refuses a malformed percent-escape rather than throwing", () => {
    // decodeURIComponent throws on "%zz"; a 404 beats a 500.
    expect(match("GET", "/open/%zz")).toBeNull();
  });

  it("ignores a trailing slash rather than 404ing on it", () => {
    expect(match("GET", "/login/")).not.toBeNull();
  });

  it("does not treat a param as matching an empty segment", () => {
    // "/open/" collapses to ["open"], which is one segment, so it must not
    // match "/open/:code" with code = "".
    expect(match("GET", "/open/")).toBeNull();
  });
});

/**
 * Added with worker-kit's first mutation run. Two mutants survived here, and
 * one of them was only killable after `matchSegments` stopped checking the
 * decoded parameter for falsiness — see `decodeParam`'s header.
 */
describe("method registration and parameter decoding", () => {
  it("registers .post under POST, so a GET to the same path is 405 and not a hit", () => {
    // The mutant that survived replaced "POST" with "" — harmless-looking,
    // because every existing test reached its route by the same utility that
    // registered it. Asserting the METHOD from outside is what catches it.
    const seen: string[] = [];
    const r = new Router<unknown>()
      .get("/thing", () => { seen.push("get"); return new Response("g"); })
      .post("/thing", () => { seen.push("post"); return new Response("p"); });

    const url = new URL("https://x.test/thing");
    const g = r.match(new Request(url, { method: "GET" }), url);
    const p = r.match(new Request(url, { method: "POST" }), url);
    expect(g).not.toBe(405);
    expect(p).not.toBe(405);
    expect(g).not.toBeNull();
    expect(p).not.toBeNull();

    const call = (m: unknown) =>
      (m as { handler: (c: never) => Response }).handler(undefined as never);
    call(g);
    call(p);
    expect(seen).toEqual(["get", "post"]);

    // A method neither utility registered still reports 405, not 404.
    expect(r.match(new Request(url, { method: "DELETE" }), url)).toBe(405);
  });

  it("refuses a MALFORMED percent-escape in a parameter — no match, never a throw", () => {
    // `%zz` throws inside decodeURIComponent. Before decodeParam's contract was
    // made strict, emptying that catch produced an identical outcome through a
    // different road, so no test could ever see the guard work.
    const r = new Router<unknown>().get("/user/:id", () => new Response("ok"));
    const url = new URL("https://x.test/user/%zz");
    expect(() => r.match(new Request(url), url)).not.toThrow();
    expect(r.match(new Request(url), url)).toBeNull();
  });

  it("decodes a legitimate escape into the parameter", () => {
    const r = new Router<unknown>().get("/user/:id", () => new Response("ok"));
    const url = new URL("https://x.test/user/a%20b");
    const m = r.match(new Request(url), url);
    expect(m).not.toBeNull();
    expect((m as { params: Record<string, string> }).params).toEqual({ id: "a b" });
  });
});

/**
 * `match()` reports the PATTERN as declared.
 *
 * This exists for telemetry, and the reason is a cardinality one rather than a
 * cosmetic one: writing the resolved path into an analytics dataset means one
 * distinct value per path parameter, which turns "how often does this route
 * fail" from one grouped row into a scan over unbounded
 * cardinality. Only the router knows which of its patterns matched.
 */
describe("matched pattern", () => {
  it("reports the pattern, not the resolved path", () => {
    const m = match("GET", "/enter/7f3a-1111-2222");
    expect(m).not.toBeNull();
    expect(m).not.toBe(405);
    expect((m as { pattern: string }).pattern).toBe("/enter/:tenantId");
  });

  it("reports a static route's own path", () => {
    expect((match("GET", "/login") as { pattern: string }).pattern).toBe("/login");
  });

  it("reports the root as `/`, not as the empty string", () => {
    // `split()` discards empty segments, so "/" and "" would otherwise be two
    // different values in a dataset that groups on this.
    expect((match("GET", "/") as { pattern: string }).pattern).toBe("/");
  });

  it("distinguishes the two `/enter/` shapes, which differ only in length", () => {
    expect((match("GET", "/enter/t1/as/u2") as { pattern: string }).pattern).toBe(
      "/enter/:tenantId/as/:appUserId",
    );
  });

  it("survives a trailing slash without becoming a second value", () => {
    expect((match("GET", "/login/") as { pattern: string }).pattern).toBe("/login");
  });
});

// `match()` collapses a method mismatch to the bare number 405, which
// leaves a caller with nothing to build RFC 9110's mandatory `Allow` header
// from. `allowedMethods()` is the missing half.
describe("allowedMethods", () => {
  const build = () =>
    new Router<unknown>()
      .get("/thing", () => new Response("g"))
      .post("/thing", () => new Response("p"))
      .get("/other/:id", () => new Response("o"));

  it("lists every method declared for a matching path, in declaration order", () => {
    expect(build().allowedMethods(new URL("https://x/thing"))).toEqual(["GET", "POST"]);
  });

  it("is empty when no route SHAPE matches, which is the 404 case not the 405 one", () => {
    expect(build().allowedMethods(new URL("https://x/nothing"))).toEqual([]);
  });

  it("matches parameterised patterns, so /other/7 reports GET", () => {
    expect(build().allowedMethods(new URL("https://x/other/7"))).toEqual(["GET"]);
  });

  // The pairing that makes it useful: exactly when match() says 405,
  // allowedMethods() is non-empty and can populate the header.
  it("is non-empty precisely when match() returns 405", () => {
    const r = build();
    const url = new URL("https://x/thing");
    expect(r.match(new Request(url, { method: "DELETE" }), url)).toBe(405);
    expect(r.allowedMethods(url).length).toBeGreaterThan(0);
  });

  it("does not repeat a method declared twice for one path", () => {
    const r = new Router<unknown>()
      .get("/dup", () => new Response("a"))
      .get("/dup", () => new Response("b"));
    expect(r.allowedMethods(new URL("https://x/dup"))).toEqual(["GET"]);
  });
});

// A caller that needs "every route this router
// holds" used to have nowhere to ask but the source file. `list()` is that
// answer, read off the real object rather than parsed from text.
describe("list", () => {
  it("reports every route in declaration order", () => {
    const r = new Router<unknown>()
      .get("/thing", () => new Response("g"))
      .post("/thing", () => new Response("p"))
      .get("/other/:id", () => new Response("o"));
    expect(r.list()).toEqual([
      { method: "GET", pattern: "/thing" },
      { method: "POST", pattern: "/thing" },
      { method: "GET", pattern: "/other/:id" },
    ]);
  });

  it("is empty for a router with nothing registered", () => {
    expect(new Router<unknown>().list()).toEqual([]);
  });

  it("normalizes a pattern the same way match() does, so the two never disagree", () => {
    // `add()` accepts "account" and "/account" as the same route; `list()`
    // must report the same spelling `match()`'s own `pattern` field would.
    const r = new Router<unknown>().get("account", () => new Response("a"));
    expect(r.list()).toEqual([{ method: "GET", pattern: "/account" }]);
    const url = new URL("https://x/account");
    const matched = r.match(new Request(url), url);
    expect(matched === 405 || matched === null ? null : matched.pattern).toBe("/account");
  });

  it("repeats a method declared twice for one path, unlike allowedMethods", () => {
    // list() is a transcript of what was registered; deduplication is
    // allowedMethods()'s own policy, not a property of the route table.
    const r = new Router<unknown>()
      .get("/dup", () => new Response("a"))
      .get("/dup", () => new Response("b"));
    expect(r.list()).toEqual([
      { method: "GET", pattern: "/dup" },
      { method: "GET", pattern: "/dup" },
    ]);
  });
});

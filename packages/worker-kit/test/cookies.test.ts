import { describe, it, expect } from "vitest";
import { readCookie, serializeCookie } from "../src/cookies";

/**
 * These two functions carry a session token in and out of the
 * browser, and until this suite existed neither had a single test — 44 mutants
 * with no coverage at all, measured on worker-kit's first mutation run.
 *
 * So the emphasis is not on the happy path. It is on the three properties that
 * make a session cookie a session cookie: the flags default SECURE rather than
 * permissive, a value survives the round trip byte for byte, and a header
 * naming several cookies yields the one that was asked for and not a prefix of
 * it.
 */

/** A request carrying `header` as its Cookie, which is all readCookie reads. */
const withCookie = (header: string) =>
  new Request("https://example.test/", { headers: { cookie: header } });

describe("readCookie", () => {
  it("finds a cookie sitting alone", () => {
    expect(readCookie(withCookie("session=abc"), "session")).toBe("abc");
  });

  it("finds one among several, at either end and in the middle", () => {
    const req = withCookie("first=1; session=abc; last=9");
    expect(readCookie(req, "first")).toBe("1");
    expect(readCookie(req, "session")).toBe("abc");
    expect(readCookie(req, "last")).toBe("9");
  });

  it("answers undefined when the request carries no Cookie header at all", () => {
    expect(readCookie(new Request("https://example.test/"), "session")).toBeUndefined();
  });

  it("answers undefined for a header that carries other cookies but not this one", () => {
    expect(readCookie(withCookie("other=1; another=2"), "session")).toBeUndefined();
  });

  it("answers undefined for an EMPTY Cookie header rather than reading on", () => {
    // "" splits to [""], which has no "=" — the early return and the loop's
    // `continue` are two different reasons to answer undefined, and a mutant
    // can delete either. This pins the first.
    expect(readCookie(withCookie(""), "session")).toBeUndefined();
  });

  it("skips a segment with no '=' instead of treating it as a match", () => {
    // A bare flag in the header must not swallow the scan.
    expect(readCookie(withCookie("bare; session=abc"), "session")).toBe("abc");
    expect(readCookie(withCookie("bare"), "bare")).toBeUndefined();
  });

  it("matches the WHOLE name, never a prefix or a suffix of one", () => {
    // `session` must not be answered by `sessionx` or by `xsession`. Without
    // the trim-and-compare this is where a session token gets read off the
    // wrong cookie.
    expect(readCookie(withCookie("sessionx=nope"), "session")).toBeUndefined();
    expect(readCookie(withCookie("xsession=nope"), "session")).toBeUndefined();
    expect(readCookie(withCookie("sessionx=nope; session=yes"), "session")).toBe("yes");
  });

  it("trims the spacing browsers actually send, on the name and on the value", () => {
    expect(readCookie(withCookie("a=1;   session=abc"), "session")).toBe("abc");
    expect(readCookie(withCookie("  session  =abc"), "session")).toBe("abc");
    // The value's trailing spaces must sit BEFORE another cookie. `Headers`
    // trims a header value's own ends, so `"session=abc  "` never reaches the
    // parser with those spaces — the first version of this assertion tested
    // nothing, and the surviving mutant on that `.trim()` is what said so.
    expect(readCookie(withCookie("session=abc  ; other=1"), "session")).toBe("abc");
  });

  it("does not read a name off a segment that has no '=' at all", () => {
    // Without the `eq === -1` guard, `part.slice(0, -1)` drops the last
    // character and "sessionX" would answer to the name "session" — returning
    // the whole segment as if it were a value.
    expect(readCookie(withCookie("sessionX"), "session")).toBeUndefined();
    expect(readCookie(withCookie("sessionX; session=real"), "session")).toBe("real");
  });

  it("finds a SINGLE-CHARACTER cookie name", () => {
    // `eq === -1` mutated to `eq === 1` skips exactly the one-character names,
    // and every other test here uses longer ones.
    expect(readCookie(withCookie("a=1"), "a")).toBe("1");
    expect(readCookie(withCookie("x=9; session=abc"), "x")).toBe("9");
  });

  it("decodes the value, so what serializeCookie encoded comes back unchanged", () => {
    const value = "a b+c/d=e;f%g";
    const header = serializeCookie("session", value).split(";")[0] as string;
    expect(readCookie(withCookie(header), "session")).toBe(value);
  });

  it("keeps '=' inside a value rather than splitting on every one", () => {
    // Base64 and JWT-shaped values end in '='. Splitting on all of them would
    // silently truncate a real token.
    expect(readCookie(withCookie("session=aGVsbG8="), "session")).toBe("aGVsbG8=");
  });

  it("answers a present-but-empty value as '' rather than undefined", () => {
    // "" and undefined mean different things to a caller: cleared, versus
    // never set. Cookie deletion is written as an empty value.
    expect(readCookie(withCookie("session="), "session")).toBe("");
  });
});

describe("serializeCookie", () => {
  it("defaults to every secure flag, because a default that must be remembered is forgotten", () => {
    const c = serializeCookie("session", "abc");
    expect(c).toBe("session=abc; Path=/; HttpOnly; Secure; SameSite=lax");
  });

  it("emits Max-Age only when one was asked for", () => {
    expect(serializeCookie("session", "abc")).not.toContain("Max-Age");
    expect(serializeCookie("session", "abc", { maxAge: 3600 })).toContain("Max-Age=3600");
  });

  it("emits Max-Age=0 — the deletion case — rather than treating 0 as absent", () => {
    // The guard is `!== undefined` and not truthiness for exactly this: 0 is
    // how a cookie is expired, and a falsy check would make deletion silently
    // do nothing.
    expect(serializeCookie("session", "", { maxAge: 0 })).toContain("Max-Age=0");
  });

  it("drops HttpOnly and Secure ONLY on an explicit false, not on any other value", () => {
    expect(serializeCookie("s", "v", { httpOnly: false })).not.toContain("HttpOnly");
    expect(serializeCookie("s", "v", { secure: false })).not.toContain("Secure");
    // undefined is not false: an option object that omits them keeps them.
    expect(serializeCookie("s", "v", { httpOnly: undefined, secure: undefined })).toContain("HttpOnly");
    expect(serializeCookie("s", "v", { httpOnly: undefined, secure: undefined })).toContain("Secure");
    expect(serializeCookie("s", "v", { httpOnly: true, secure: true })).toContain("HttpOnly");
  });

  it("honours an explicit path and SameSite, and falls back to the safe ones", () => {
    expect(serializeCookie("s", "v", { path: "/panel" })).toContain("Path=/panel");
    expect(serializeCookie("s", "v", { sameSite: "strict" })).toContain("SameSite=strict");
    expect(serializeCookie("s", "v", { sameSite: "none" })).toContain("SameSite=none");
    expect(serializeCookie("s", "v", {})).toContain("Path=/");
    expect(serializeCookie("s", "v", {})).toContain("SameSite=lax");
  });

  it("encodes the value so a ';' in a token cannot forge a second attribute", () => {
    // This is the injection that matters here: an un-encoded ';' would let a
    // value append `Path=/` or drop a flag.
    const c = serializeCookie("session", "a;Path=/evil");
    expect(c).toContain("session=a%3BPath%3D%2Fevil");
    expect(c.split("; ").filter((p) => p.startsWith("Path="))).toHaveLength(1);
  });

  it("joins with '; ' — one separator, so the header parses as attributes", () => {
    expect(serializeCookie("s", "v").split("; ")).toEqual([
      "s=v",
      "Path=/",
      "HttpOnly",
      "Secure",
      "SameSite=lax",
    ]);
  });

  it("puts the name=value pair FIRST, which is where a parser looks for it", () => {
    expect(serializeCookie("session", "abc", { maxAge: 60 }).startsWith("session=abc;")).toBe(true);
  });
});

/**
 * `Domain`, held to 100% mutation.
 *
 * This attribute decides whether signing in once covers the whole network or
 * only the host that issued the cookie, so every branch is a reachability
 * decision rather than formatting. The empty case is the one with teeth: a
 * malformed `Domain=` makes a browser reject the ENTIRE cookie, so getting it
 * wrong does not widen a session, it ends one.
 */
describe("serializeCookie — Domain", () => {
  it("emits no Domain at all when none is asked for, so a cookie stays host-only", () => {
    // The default has to be the narrow one. A session that silently reached
    // every subdomain because someone forgot an option would be a security
    // change nobody decided on.
    expect(serializeCookie("session", "abc")).not.toContain("Domain");
  });

  it("emits the domain it was given", () => {
    expect(serializeCookie("session", "abc", { domain: "example.com" })).toContain(
      "Domain=example.com",
    );
  });

  it("puts Domain before Path, the order every Set-Cookie is written in", () => {
    expect(serializeCookie("s", "v", { domain: "example.com", maxAge: 60 }).split("; ")).toEqual([
      "s=v",
      "Domain=example.com",
      "Path=/",
      "Max-Age=60",
      "HttpOnly",
      "Secure",
      "SameSite=lax",
    ]);
  });

  it("treats an EMPTY domain as absent — `Domain=` would void the whole cookie", () => {
    // An unset environment variable arrives as "" far more often than as
    // undefined. Emitting `Domain=` for it would make a browser discard the
    // cookie entirely: everyone signed out, and nothing in the log to say why.
    expect(serializeCookie("session", "abc", { domain: "" })).not.toContain("Domain");
  });

  it("treats a whitespace-only domain as absent too", () => {
    expect(serializeCookie("session", "abc", { domain: "   " })).not.toContain("Domain");
  });

  it("trims a domain, because a pasted value arrives with a newline", () => {
    expect(serializeCookie("s", "v", { domain: "  example.com\n" })).toContain(
      "Domain=example.com;",
    );
  });

  it("strips ONE leading dot, so the two legal spellings emit one header", () => {
    // RFC 6265 5.2.3: a user agent ignores a leading dot, so `.example.com`
    // and `example.com` already behave identically. Emitting one canonical
    // form means two spellings cannot look like two different decisions.
    const dotted = serializeCookie("s", "v", { domain: ".example.com" });
    const plain = serializeCookie("s", "v", { domain: "example.com" });
    expect(dotted).toBe(plain);
    expect(dotted).toContain("Domain=example.com;");
  });

  it("strips the dot only from the FRONT, never from inside the name", () => {
    // A mutant stripping the first character unconditionally, or matching the
    // dot anywhere, still produces something domain-shaped — and wrong.
    expect(serializeCookie("s", "v", { domain: "farm.example.com" })).toContain(
      "Domain=farm.example.com;",
    );
  });

  it("strips one dot, not a run of them, leaving anything odd visible", () => {
    expect(serializeCookie("s", "v", { domain: "..example.com" })).toContain(
      "Domain=.example.com;",
    );
  });

  it("leaves every other attribute exactly as it was", () => {
    const c = serializeCookie("s", "v", { domain: "example.com", sameSite: "strict", path: "/x" });
    expect(c).toContain("Path=/x");
    expect(c).toContain("SameSite=strict");
    expect(c).toContain("HttpOnly");
    expect(c).toContain("Secure");
  });
});

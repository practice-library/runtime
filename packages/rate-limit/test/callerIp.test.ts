import { describe, it, expect } from "vitest";
import { extractCallerIp, hashIp } from "../src/callerIp";

function reqWithHeaders(headers: Record<string, string>) {
  return {
    headers: {
      get(name: string): string | null {
        return headers[name.toLowerCase()] ?? null;
      },
    },
  };
}

describe("extractCallerIp", () => {
  it("returns the fallback when no relevant header is present", () => {
    expect(extractCallerIp(reqWithHeaders({}))).toBe("unknown");
  });

  it("uses a custom fallback when provided", () => {
    expect(extractCallerIp(reqWithHeaders({}), { fallback: "no-ip" })).toBe("no-ip");
  });

  it("cf-connecting-ip wins over x-forwarded-for — the only header here a client cannot forge", () => {
    // The host sets `cf-connecting-ip` on every Worker request and
    // overwrites any client-supplied value. `x-forwarded-for` at Worker time is
    // whatever the CLIENT sent, because the host's proxy has not re-added it
    // yet, so preferring it would let a caller pick their own bucket.
    const req = reqWithHeaders({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "9.9.9.9" });
    expect(extractCallerIp(req)).toBe("1.2.3.4");
  });

  it("...even when the client sends a forged chain, the real IP still wins", () => {
    const req = reqWithHeaders({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "203.0.113.1, 198.51.100.2" });
    expect(extractCallerIp(req)).toBe("1.2.3.4");
  });

  it("falls back to x-forwarded-for off the host, where cf-connecting-ip does not exist", () => {
    const req = reqWithHeaders({ "x-forwarded-for": "5.6.7.8" });
    expect(extractCallerIp(req)).toBe("5.6.7.8");
  });

  it("no longer reads x-vercel-forwarded-for — nothing can send it, the projects are deleted", () => {
    const req = reqWithHeaders({ "x-vercel-forwarded-for": "1.2.3.4" });
    expect(extractCallerIp(req)).toBe("unknown");
  });

  it("the fallback pools every unidentifiable caller into ONE bucket, which is the whole risk", () => {
    // Two different requests with no usable header produce the SAME key, so a
    // limiter keyed on this counts them together. With a header list that
    // misses on Workers, that is every honest visitor.
    const a = extractCallerIp(reqWithHeaders({ "user-agent": "one" }));
    const b = extractCallerIp(reqWithHeaders({ "user-agent": "two" }));
    expect(a).toBe(b);
  });

  it("takes the first entry of a comma-separated forwarded-for chain, trimmed", () => {
    const req = reqWithHeaders({ "x-forwarded-for": " 5.6.7.8 , 9.9.9.9" });
    expect(extractCallerIp(req)).toBe("5.6.7.8");
  });

  it("an explicit header list still overrides the default, for a caller that knows better", () => {
    const req = reqWithHeaders({ "cf-connecting-ip": "1.2.3.4", "x-forwarded-for": "5.6.7.8" });
    expect(extractCallerIp(req, { headerNames: ["x-forwarded-for"] })).toBe("5.6.7.8");
  });

  it("falls back on an empty-string header value rather than returning the empty string", () => {
    const req = reqWithHeaders({ "x-forwarded-for": "" });
    expect(extractCallerIp(req)).toBe("unknown");
  });
});

describe("hashIp", () => {
  it("is deterministic sha256 hex, not a raw passthrough", () => {
    const hash = hashIp("1.2.3.4");
    expect(hash).not.toBe("1.2.3.4");
    expect(hash).toMatch(/^[a-f0-9]{64}$/);
    expect(hashIp("1.2.3.4")).toBe(hash);
  });

  it("different IPs hash differently", () => {
    expect(hashIp("1.2.3.4")).not.toBe(hashIp("5.6.7.8"));
  });
});

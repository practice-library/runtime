import { describe, expect, it } from "vitest";
import { createHmac } from "node:crypto";
import { DEFAULT_WEBHOOK_MAX_BYTES, parseJsonObject, SignedWebhook, WEBHOOK_REFUSAL_STATUS } from "../src/signedWebhook";

const SECRET = "test-only";
const sign = (body: string, secret = SECRET) => createHmac("sha256", secret).update(body).digest("hex");
const verify = (raw: string, sig: string | null, secret: string) => sig !== null && sig === sign(raw, secret);

function hook(over: Partial<ConstructorParameters<typeof SignedWebhook<Record<string, unknown>>>[0]> = {}) {
  return new SignedWebhook<Record<string, unknown>>({
    header: "x-sig",
    secret: () => SECRET,
    verify,
    parse: parseJsonObject,
    ...over,
  });
}

function post(body: string, headers: Record<string, string> = {}) {
  return new Request("https://x.test/hook", { method: "POST", headers, body });
}

describe("SignedWebhook — the order is the security argument", () => {
  it("refuses an oversized body BEFORE looking at the secret or the signature", async () => {
    let secretAsked = false;
    const r = await hook({ secret: () => ((secretAsked = true), SECRET) }).receive(post("x".repeat(DEFAULT_WEBHOOK_MAX_BYTES + 1)));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.refusal).toBe("too-large");
      expect(r.response.status).toBe(413);
    }
    expect(secretAsked).toBe(false);
  });

  it("accepts a body of exactly the cap", async () => {
    const body = JSON.stringify({ pad: "x".repeat(DEFAULT_WEBHOOK_MAX_BYTES - 10) });
    expect(body.length).toBe(DEFAULT_WEBHOOK_MAX_BYTES);
    expect((await hook().receive(post(body, { "x-sig": sign(body) }))).ok).toBe(true);
  });

  it("answers 503 with no secret, and NEVER verifies against an empty one", async () => {
    const body = "{}";
    for (const secret of [null, ""]) {
      let verified = false;
      const r = await hook({ secret: () => secret, verify: () => ((verified = true), true) }).receive(post(body, { "x-sig": sign(body) }));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.response.status).toBe(503);
      expect(verified).toBe(false);
    }
  });

  it("hands the verifier the RAW bytes and the header as sent, null when absent", async () => {
    const raw = '{  "a" : 1 ,\n "b":2 }';
    const seen: unknown[] = [];
    await hook({ verify: (r, s, k) => ((seen.push([r, s, k])), true) }).receive(post(raw));
    expect(seen).toEqual([[raw, null, SECRET]]);
  });

  it("refuses a wrong, absent or wrong-length signature with 401 and parses nothing", async () => {
    let parsed = false;
    const h = hook({ parse: (raw) => ((parsed = true), parseJsonObject(raw)) });
    const attempts: Array<Record<string, string>> = [{}, { "x-sig": "" }, { "x-sig": "deadbeef" }, { "x-sig": sign("{}", "other") }];
    for (const headers of attempts) {
      const r = await h.receive(post("{}", headers));
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.response.status).toBe(401);
    }
    expect(parsed).toBe(false);
  });

  it("answers 400, not 500, for a correctly-signed body that is not an envelope", async () => {
    for (const body of ["not json", "null", "[]", '"s"', "7"]) {
      const r = await hook().receive(post(body, { "x-sig": sign(body) }));
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.refusal).toBe("not-json");
        expect(r.response.status).toBe(400);
      }
    }
  });

  it("returns the parsed event and the raw body on success", async () => {
    const body = JSON.stringify({ event: "x" });
    const r = await hook().receive(post(body, { "x-sig": sign(body) }));
    expect(r).toEqual({ ok: true, event: { event: "x" }, rawBody: body });
  });

  it("uses the default sentences and a caller's words when given", async () => {
    const dflt = await hook().receive(post("{}"));
    if (!dflt.ok) expect(await dflt.response.json()).toEqual({ error: "Invalid webhook signature." });
    const own = await hook({ messages: { "bad-signature": "invalid signature" } }).receive(post("{}"));
    if (!own.ok) expect(await own.response.json()).toEqual({ error: "invalid signature" });
  });

  it("maps every refusal to exactly one status", () => {
    expect(WEBHOOK_REFUSAL_STATUS).toEqual({ "too-large": 413, unconfigured: 503, "bad-signature": 401, "not-json": 400 });
  });

  it("never lets the secret reach a response", async () => {
    for (const body of ["x".repeat(DEFAULT_WEBHOOK_MAX_BYTES + 1), "{}", "not json"]) {
      const r = await hook({ secret: () => "s3cr3t-value" }).receive(post(body, { "x-sig": "nope" }));
      if (!r.ok) expect(await r.response.text()).not.toContain("s3cr3t-value");
    }
  });
});

describe("parseJsonObject", () => {
  it("is null for non-JSON, null, scalars and arrays; an object otherwise", () => {
    for (const s of ["nope", "null", "1", '"a"', "[]", "[1]"]) expect(parseJsonObject(s)).toBeNull();
    expect(parseJsonObject('{"k":1}')).toEqual({ k: 1 });
  });
});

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

// The cap counts bytes and stops the read. The fake request hands
// `receive` the only two members it reads, so a test can set any
// `content-length` and count the chunks pulled.
describe("SignedWebhook — the cap counts bytes and stops the read", () => {
  const enc = new TextEncoder();
  const fake = (chunks: Uint8Array[], headers: Record<string, string> = {}) => {
    const seen = { pulls: 0, cancelled: false };
    let i = 0;
    const body = new ReadableStream<Uint8Array>(
      {
        pull(c) {
          seen.pulls++;
          if (i < chunks.length) c.enqueue(chunks[i++]);
          else c.close();
        },
        cancel() {
          seen.cancelled = true;
        },
      },
      { highWaterMark: 0 },
    );
    return { seen, req: { headers: new Headers(headers), body } as unknown as Request };
  };
  const capture = (over: Partial<ConstructorParameters<typeof SignedWebhook<Record<string, unknown>>>[0]> = {}) => {
    const got: { raw: string | null; secretAsked: boolean } = { raw: null, secretAsked: false };
    const h = hook({
      secret: () => ((got.secretAsked = true), SECRET),
      verify: (raw) => ((got.raw = raw), true),
      parse: () => ({}),
      ...over,
    });
    return { got, h };
  };

  it("(a) refuses a body under the cap in characters and over it in bytes, before the secret is asked", async () => {
    const body = "é".repeat(DEFAULT_WEBHOOK_MAX_BYTES / 2 + 1);
    expect(body.length).toBeLessThan(DEFAULT_WEBHOOK_MAX_BYTES);
    const { got, h } = capture();
    const r = await h.receive(post(body));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.refusal).toBe("too-large");
      expect(r.response.status).toBe(413);
    }
    expect(got.secretAsked).toBe(false);
  });

  it("(b) accepts a multi-byte body of exactly the cap in bytes and hands the verifier the same text", async () => {
    const body = JSON.stringify({ pad: "é".repeat((DEFAULT_WEBHOOK_MAX_BYTES - 10) / 2) });
    expect(enc.encode(body).byteLength).toBe(DEFAULT_WEBHOOK_MAX_BYTES);
    const { got, h } = capture();
    const r = await h.receive(post(body));
    expect(r.ok).toBe(true);
    expect(got.raw).toBe(body);
  });

  it("(c) cancels a stream that goes past the cap and pulls fewer chunks than it holds", async () => {
    const chunks = Array.from({ length: 100 }, () => new Uint8Array(20_000).fill(0x78));
    const { seen, req } = fake(chunks);
    const r = await hook().receive(req);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal).toBe("too-large");
    expect(seen.cancelled).toBe(true);
    expect(seen.pulls).toBeLessThan(10);
  });

  it("(d) refuses a content-length that is a whole number over the cap and pulls no chunk", async () => {
    const { seen, req } = fake([enc.encode("{}")], { "content-length": String(DEFAULT_WEBHOOK_MAX_BYTES + 1) });
    const r = await hook().receive(req);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.refusal).toBe("too-large");
    expect(seen.pulls).toBe(0);
  });

  it("(e) a declared length never lifts the cap; a whole number in bounds and a non-number are read", async () => {
    const over = enc.encode("x".repeat(DEFAULT_WEBHOOK_MAX_BYTES + 1));
    for (const declared of ["10", "0", "abc", "-5", "+70000", "70000.0", "0x10000", "1e9", " 70000", "\u00a0", ""]) {
      const r = await hook().receive(fake([over], { "content-length": declared }).req);
      expect(r.ok ? "accepted" : r.refusal, declared).toBe("too-large");
    }
    const exact = enc.encode("é".repeat(DEFAULT_WEBHOOK_MAX_BYTES / 2));
    expect((await capture().h.receive(fake([exact], { "content-length": String(DEFAULT_WEBHOOK_MAX_BYTES) }).req)).ok).toBe(true);
    expect((await capture().h.receive(fake([enc.encode("{}")], { "content-length": "abc" }).req)).ok).toBe(true);
  });

  it("(f) hands the verifier the text Request.text() gives for the same bytes", async () => {
    const bodies = [
      new Uint8Array([0xef, 0xbb, 0xbf, ...enc.encode("{}")]),
      new Uint8Array([0x7b, 0xff, 0x7d]),
      enc.encode('{"k":"é€😀"}'),
    ];
    for (const bytes of bodies) {
      const want = await new Request("https://x.test/hook", { method: "POST", body: bytes }).text();
      const { got, h } = capture();
      await h.receive(fake([bytes.slice(0, 2), bytes.slice(2)]).req);
      expect(got.raw).toBe(want);
    }
    expect(bodies).toHaveLength(3);
  });

  it("(g) a caller's maxBytes counts bytes", async () => {
    const five = await capture({ maxBytes: 10 }).h.receive(post("é".repeat(5)));
    const six = await capture({ maxBytes: 10 }).h.receive(post("é".repeat(6)));
    expect(five.ok).toBe(true);
    expect(six.ok).toBe(false);
    if (!six.ok) expect(six.refusal).toBe("too-large");
  });

  it("(h) no body reaches the verifier as the empty string, and a stream error rejects with that error", async () => {
    const { got, h } = capture();
    await h.receive({ headers: new Headers(), body: null } as unknown as Request);
    expect(got.raw).toBe("");
    const broken = new ReadableStream<Uint8Array>({ pull: (c) => c.error(new Error("socket reset")) });
    await expect(hook().receive({ headers: new Headers(), body: broken } as unknown as Request)).rejects.toThrow("socket reset");
  });

  it("refuses an over-cap body when the request was cloned and the copy is not read", async () => {
    const req = post("x".repeat(DEFAULT_WEBHOOK_MAX_BYTES + 1));
    req.clone();
    const r = await hook().receive(req);
    expect(r.ok ? "accepted" : r.refusal).toBe("too-large");
  });
});

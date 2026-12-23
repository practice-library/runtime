// The preamble every signed webhook would otherwise write by hand, once.
//
// A webhook route reads the body, caps it, looks up the secret, verifies the
// HMAC over the RAW bytes and parses — in that order, because the order
// IS the security argument: cap before hashing (an unbounded SHA-256 is a
// denial of service that needs no signature), refuse outright with no secret
// (never skip verification), verify the raw bytes before any parse (key order
// and whitespace do not survive a round trip), and only then touch a row.
// Written once per route it is one more chance per route to reorder a step
// or to ship the parse bug `parseJsonObject` below guards against.
//
// This class holds the ORDER and nothing product-shaped. The signature scheme
// (`verify`), the secret's source and the envelope's shape (`parse`) are
// injected, so a flat HMAC over the raw body and a `ts:body` composite share
// one receiver; the seam exists because holding the ORDER is what the class
// is for, not the scheme count. Refusal sentences are injectable too: callers
// may already pin their own wording in tests, and a class that forced one
// wording would make every such caller rewrite its tests to adopt it.

import { json } from "./html.js";

export type WebhookRefusal = "too-large" | "unconfigured" | "bad-signature" | "not-json";

export type Received<E> =
  | { ok: true; event: E; rawBody: string }
  | { ok: false; refusal: WebhookRefusal; response: Response };

export interface SignedWebhookOptions<E> {
  /** The header the processor signs the body into, e.g. `x-signature`. */
  header: string;
  /** Most body this route will hash. Checked BEFORE the HMAC, after nothing. */
  maxBytes?: number;
  /** The signing secret this deployment holds, or `null` — which answers 503
   *  and never verifies against an empty string. */
  secret: () => string | null;
  /** The processor's scheme over the RAW body. Must not throw on untrusted
   *  input; an absent header arrives as `null`. */
  verify: (rawBody: string, signature: string | null, secret: string) => boolean;
  /** The envelope, or `null` when the correctly-signed body is not one. */
  parse: (rawBody: string) => E | null;
  /** Per-refusal wording. Defaults are `DEFAULT_MESSAGES`. */
  messages?: Partial<Record<WebhookRefusal, string>>;
}

export const WEBHOOK_REFUSAL_STATUS: Readonly<Record<WebhookRefusal, number>> = Object.freeze({
  "too-large": 413,
  unconfigured: 503,
  "bad-signature": 401,
  "not-json": 400,
});

const DEFAULT_MESSAGES: Readonly<Record<WebhookRefusal, string>> = Object.freeze({
  "too-large": "Webhook body is too large.",
  unconfigured: "Webhook signing is not configured on this deployment.",
  "bad-signature": "Invalid webhook signature.",
  "not-json": "Webhook payload is not a JSON object.",
});

export const DEFAULT_WEBHOOK_MAX_BYTES = 65_536;

export class SignedWebhook<E> {
  private readonly messages: Readonly<Record<WebhookRefusal, string>>;
  private readonly maxBytes: number;

  constructor(private readonly opts: SignedWebhookOptions<E>) {
    this.messages = { ...DEFAULT_MESSAGES, ...(opts.messages ?? {}) };
    this.maxBytes = opts.maxBytes ?? DEFAULT_WEBHOOK_MAX_BYTES;
  }

  /** Read, cap, secret, verify, parse — the whole preamble, in the only safe order. */
  async receive(req: Request): Promise<Received<E>> {
    // The cap counts BYTES and stops the read: a declared length that is a
    // whole number over the cap is refused unread; any other value is ignored
    // and the stream bound decides.
    const declared = req.headers.get("content-length");
    if (declared !== null && /^[0-9]+$/.test(declared) && Number(declared) > this.maxBytes) return this.refuse("too-large");
    const bytes = await readBounded(req.body, this.maxBytes);
    if (bytes === null) return this.refuse("too-large");
    // Decoded as `Request.text()` decodes: UTF-8, a BOM dropped, a bad byte replaced.
    const rawBody = new TextDecoder().decode(bytes);

    const secret = this.opts.secret();
    if (typeof secret !== "string" || secret.length === 0) return this.refuse("unconfigured");

    const signature = req.headers.get(this.opts.header);
    if (!this.opts.verify(rawBody, signature, secret)) return this.refuse("bad-signature");

    const event = this.opts.parse(rawBody);
    if (event === null) return this.refuse("not-json");
    return { ok: true, event, rawBody };
  }

  private refuse(refusal: WebhookRefusal): Received<E> {
    return {
      ok: false,
      refusal,
      response: json({ error: this.messages[refusal] }, { status: WEBHOOK_REFUSAL_STATUS[refusal] }),
    };
  }
}

/**
 * At most `max` bytes of `body`, or `null` once the total passes `max`: the
 * chunk that crosses the cap is dropped and the reader cancelled, so no later
 * chunk is pulled. No body is the empty body. A stream error rejects, as
 * `Request.text()` does; an error from the cancel itself is not the caller's.
 * The cancel is not awaited: on a cloned request it can stay pending until the
 * copy is cancelled or read to its end.
 */
async function readBounded(body: ReadableStream<Uint8Array> | null, max: number): Promise<Uint8Array | null> {
  if (body === null) return new Uint8Array(0);
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      void reader.cancel().catch(() => {});
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

/**
 * The parse every webhook route needs and is easy to ship without: a
 * correctly-signed body that is not JSON throws out of
 * `JSON.parse`; a bare `null` IS valid JSON and throws on the next property
 * read; an array passes both of those checks and is still not an envelope.
 * `null` for all three, so the route answers one clean 400.
 */
export function parseJsonObject(rawBody: string): Record<string, unknown> | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody);
  } catch {
    return null;
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

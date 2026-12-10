export type WebhookRefusal = "too-large" | "unconfigured" | "bad-signature" | "not-json";
export type Received<E> = {
    ok: true;
    event: E;
    rawBody: string;
} | {
    ok: false;
    refusal: WebhookRefusal;
    response: Response;
};
export interface SignedWebhookOptions<E> {
    /** The header the processor signs the body into, e.g. `x-razorpay-signature`. */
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
export declare const WEBHOOK_REFUSAL_STATUS: Readonly<Record<WebhookRefusal, number>>;
export declare const DEFAULT_WEBHOOK_MAX_BYTES = 65536;
export declare class SignedWebhook<E> {
    private readonly opts;
    private readonly messages;
    private readonly maxBytes;
    constructor(opts: SignedWebhookOptions<E>);
    /** Read, cap, secret, verify, parse — the whole preamble, in the only safe order. */
    receive(req: Request): Promise<Received<E>>;
    private refuse;
}
/**
 * The parse every webhook route needs and is easy to ship without: a
 * correctly-signed body that is not JSON throws out of
 * `JSON.parse`; a bare `null` IS valid JSON and throws on the next property
 * read; an array passes both of those checks and is still not an envelope.
 * `null` for all three, so the route answers one clean 400.
 */
export declare function parseJsonObject(rawBody: string): Record<string, unknown> | null;

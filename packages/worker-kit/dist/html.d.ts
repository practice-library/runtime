/** HTML-escape. Applied to every interpolation that is not `raw()`. */
export declare function esc(value: unknown): string;
/** Marks a string as already-safe HTML. Named so an audit can grep for it. */
export declare class Raw {
    readonly value: string;
    constructor(value: string);
}
export declare function raw(value: string): Raw;
export declare function html(strings: TemplateStringsArray, ...values: unknown[]): Raw;
/** Everything the document shell needs to render one page. */
export interface PageOptions {
    title: string;
    body: Raw;
    /**
     * The tags every document opens its head with (charset and viewport). The
     * caller supplies them, as `Raw`, so the markup that names those tags stays
     * in the caller's own tree and this package writes none.
     */
    prelude: Raw;
    /** Inline script text. Requires `nonce` — see `page()`. */
    script?: string;
    /**
     * The CSP nonce this document's inline script carries.
     *
     * Prefer `pageResponse()`, which mints it and attaches it to the response in
     * the same call, so the tag and the header cannot disagree. This option is
     * the seam that makes that possible, and is also what lets a test render a
     * document with a KNOWN nonce.
     */
    nonce?: string;
    head?: Raw;
}
/**
 * The document shell. One place, so a page cannot forget its head prelude:
 * `prelude` is required.
 *
 * `head` appends to `<head>`, and exists for exactly one class of thing: tags a
 * third party requires to be there and that must be INSIDE the head to count.
 * Google's site-verification markup tag is the first — the OAuth branding review
 * refuses a home page whose domain is unverified, and the markup method is the
 * only one of Google's three a Worker can serve without touching DNS.
 *
 * It takes `Raw`, not a string, so the caller has to have gone through `html`
 * or `raw` to build it — an escape hatch that is at least a NAMED one.
 *
 * A SCRIPT WITH NO NONCE IS A SCRIPT THAT WILL NOT RUN.
 *
 * `script-src` no longer carries `'unsafe-inline'`, so a `<script>` without a
 * `nonce` attribute is refused by the browser SILENTLY: the page renders, looks
 * right, and does nothing. That is the specific failure the throw below exists
 * to convert into a loud one, at the first render rather than in production.
 *
 * It is unreachable from `pageResponse()`, which always supplies one. It is
 * reachable from a future caller reaching for `page()` directly, which is
 * exactly who needs to be told.
 */
export declare function page(options: PageOptions): string;
/**
 * A document and the nonce its CSP needs, produced together.
 *
 * THIS IS THE WHOLE MECHANISM, and it is one function on purpose. The nonce
 * has to reach two places for one response - the `<script nonce="...">` in the
 * body and `script-src 'nonce-...'` in the header - and those two places are
 * written by code at opposite ends of the request. Minting it in the renderer
 * and carrying it OUT on the response means the header is derived from the
 * document that actually shipped, rather than the two being kept in step by
 * whoever remembers.
 *
 * A page with no `script` gets no nonce and therefore `script-src 'self'`,
 * which is tighter still. Nothing here has to opt in to that.
 */
export declare function pageResponse(options: Omit<PageOptions, "nonce">, init?: ResponseInit): Response;
/**
 * Merge a response's own default headers with a caller's, so the CALLER WINS
 * whatever case they spell the name in.
 *
 * THIS FIXES A REAL BUG, reproduced before it was written. Every builder below used to spread `{ "content-type": default,
 * ...init.headers }`. A plain object treats `Content-Type` and `content-type`
 * as TWO KEYS, and `new Response` APPENDS duplicate header names rather than
 * overwriting, so a caller passing the capitalised spelling got:
 *
 *     "application/json; charset=utf-8, text/plain"
 *
 * — a malformed content type no client parses as either. `htmlResponse`'s own
 * test asserts the caller "OVERRIDE"s the content type and passes, because it
 * happens to use the lowercase spelling; the contract was simply false for the
 * other two.
 *
 * `Headers` normalises names to lower case as it iterates, which is exactly
 * the normalisation the plain-object spread was missing, so the caller's value
 * lands on the same key as the default and replaces it.
 */
export declare function mergeHeaders(defaults: Record<string, string>, init: ResponseInit["headers"]): Record<string, string>;
export declare function htmlResponse(body: string, init?: ResponseInit): Response;
export declare function json(data: unknown, init?: ResponseInit): Response;
/**
 * 303, deliberately, not 302.
 *
 * Every redirect in this service follows either a GET or a form POST, and after a
 * POST the browser must switch to GET. 302's method handling is
 * implementation-defined and historically wrong; 303 says what is meant.
 */
export declare function redirect(to: string, init?: ResponseInit): Response;

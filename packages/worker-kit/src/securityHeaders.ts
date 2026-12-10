/**
 * The response headers a browser needs in order to defend a page, in ONE
 * place.
 *
 * WHY. A Worker that never ran on Next has no `next.config.js` to port headers
 * out of, so it can easily ship with none of them. The worst case is a login
 * page on the origin that holds the session cookie: with no
 * `frame-ancestors` it can be put in a third-party iframe (clickjacking).
 *
 * Copying one service's header file into every other service is the obvious
 * fix and the wrong one: copies of a security policy drift, and the drift is
 * silent because nothing compares them. One definition, adopted, is the whole
 * point.
 */

/** Everything a page is allowed to reach, beyond its own origin. */
export interface SecurityHeaderOptions {
  /**
   * Extra `connect-src` origins. `'self'` is always included; this is for the
   * API hosts a page's own scripts call (a hosted database API, say).
   */
  connectSrc?: readonly string[];
  /**
   * The nonce this ONE response's inline `<script>` carries, if it has one.
   *
   * THIS REPLACES `allowInlineScript`, and the replacement is the point
   * rather than a rename. That option put `'unsafe-inline'` in `script-src`,
   * which is not a narrowing of anything: it says *every* inline script
   * executes, including one an HTML injection wrote — worst of all on a login
   * page.
   *
   * WHY A NONCE AND NOT A `'sha256-…'` HASH. Both
   * of the reasons are structural, not effort:
   *
   *   1. The scripts are DYNAMIC. A route may build its script from
   *      per-request data (a branding colour, say), so the text differs per
   *      request. There is no static hash to precompute — one would have to be
   *      computed per response anyway, which is the whole cost of a nonce with
   *      none of the simplicity.
   *   2. Hashing is ASYNC and rendering is SYNC. `crypto.subtle.digest` returns
   *      a Promise; `page()` returns a string, and every one of its callers is
   *      a synchronous expression inside a handler. Making it async ripples
   *      through the module system for no security gain.
   *
   * `crypto.getRandomValues` is synchronous, works with arbitrary script text,
   * and is exactly what CSP3 designed nonces for. See `createScriptNonce`.
   *
   * A browser IGNORES `'unsafe-inline'` in a directive that also carries a
   * nonce, so emitting both would be a lie in the header rather than a
   * fallback — this function therefore emits one or the other and never both.
   */
  scriptNonce?: string;
  /**
   * HSTS lifetime in seconds. One year by default, which is the value every
   * scanner expects to see. `0` omits the header entirely — for a host that is
   * genuinely served over plain HTTP.
   */
  hstsMaxAge?: number;
  /**
   * `includeSubDomains` on the apex commits EVERY subdomain to HTTPS, which is
   * correct when every subdomain is yours and served over HTTPS — but it is
   * a commitment a future subdomain inherits, so it is a parameter rather than
   * an assumption.
   */
  hstsIncludeSubDomains?: boolean;
}

const DEFAULT_HSTS_MAX_AGE = 31_536_000;

/**
 * How a per-request nonce reaches the one place that writes the CSP.
 *
 * The header is an INTERNAL carrier, set by `pageResponse()` on the response
 * whose body it just wrote a `<script nonce="…">` into, and removed by
 * `withSecurityHeaders` before that response leaves the Worker.
 *
 * WHY A CARRIER ON THE RESPONSE, and not the two obvious alternatives:
 *
 *   - A module-scope mutable is WRONG and must never be used. A Workers isolate
 *     serves concurrent requests from one module instance, so a shared variable
 *     leaks one visitor's nonce into another visitor's document — which makes
 *     the nonce guessable by any concurrent visitor and is strictly worse than
 *     the `'unsafe-inline'` it replaced.
 *   - A `WeakMap` keyed on the `Request` would WORK TODAY, and that is the
 *     problem with it. It was checked rather than dismissed:
 *     an OAuth provider library may hand the same `Request` object to
 *     `defaultHandler` and return its `Response` untouched, so identity can
 *     survive. It survives because of a third party's internals,
 *     which nothing in this repo tests and a patch release may change — and the
 *     failure would be a page whose script silently stops running.
 *   - A `WeakMap` keyed on the `Response` fails outright: a HEAD path that
 *     builds a NEW `Response` from the old one's headers which carries a header across and
 *     drops a WeakMap entry.
 *
 * The carrier has no shared state of any kind: the value lives on the very
 * `Response` object the render produced, so two concurrent renders cannot
 * observe each other's value even in principle.
 *
 * Leaking it would not be a vulnerability in any case — the recipient already
 * holds the nonce, in the HTML — but it is stripped anyway, because a header
 * nobody outside this package understands is noise on the wire.
 */
export const SCRIPT_NONCE_HEADER = "x-script-nonce";

/** 16 bytes = 128 bits, which is the floor CSP3 §1.4 names for a nonce. */
const NONCE_BYTES = 16;

/**
 * Exactly the shape `createScriptNonce` mints: base64 of 16 bytes, which is 22
 * base64 characters and two pad characters.
 *
 * `readScriptNonce` validates against this rather than trusting the header,
 * and that is not ceremony. The value is interpolated into the CSP, so a
 * response that arrived from somewhere else carrying
 * `x-script-nonce: x'; script-src *` would otherwise REWRITE the policy
 * it is supposed to tighten. The caller applies these headers to a response
 * it did not necessarily build.
 */
/**
 * A FUNCTION, NOT A MODULE-SCOPE CONSTANT, and the reason is measured.
 *
 * This was `const NONCE_PATTERN = /^…$/`. A regex literal at module scope is a
 * STATIC mutant to Stryker, and its mutants were reported SURVIVED while being
 * demonstrably killable: applying `/[A-Za-z0-9+/]{22}==$/` (the `^` dropped) by
 * hand makes the suite fail, and the same mutant under `pnpm mutate` scored
 * survived. Moving the literal inside a function — nothing else changed —
 * killed both `Regex` mutants.
 *
 * So the ANCHORS on a security validator were unmeasurable: the tooling
 * reported green over something it could not see. A regex literal inside a function is
 * compiled once by V8 anyway, so this costs nothing and makes the guard
 * checkable.
 */
function looksLikeNonce(value: string): boolean {
  return /^[A-Za-z0-9+/]{22}==$/.test(value);
}

/**
 * A fresh, unguessable nonce for one response.
 *
 * `crypto.getRandomValues` is the CSPRNG in both runtimes this package targets
 * (workerd and node >= 22) and it is SYNCHRONOUS, which is what makes a nonce
 * usable from `page()` where a `crypto.subtle.digest` hash is not.
 *
 * `Math.random` would be catastrophic here and is worth naming: it is seeded
 * per isolate and predictable from prior outputs, so an attacker who can read
 * one page's nonce could compute the next visitor's. That is the exact property
 * a nonce exists to deny.
 */
export function createScriptNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(NONCE_BYTES));
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

/**
 * The nonce a response is carrying, or `undefined` if it carries none.
 *
 * `undefined` is the right answer for every response with no inline script —
 * an API JSON body, a redirect, anything the OAuth provider produced — and it
 * yields `script-src 'self'`, which is the tightest the directive gets.
 */
export function readScriptNonce(res: Response): string | undefined {
  const value = res.headers.get(SCRIPT_NONCE_HEADER);
  // `value !== null` is EQUIVALENT AT RUNTIME and REQUIRED AT COMPILE
  // TIME, which is why its mutant survives and must. Dropping it leaves
  // `looksLikeNonce(null)`, where `RegExp.test` coerces to the string "null"
  // and fails the pattern anyway — so no input distinguishes the two. But
  // `value` is `string | null` here, so the check is also the type narrowing
  // that lets `looksLikeNonce(value: string)` be called at all: remove it and
  // `pnpm build` fails. A survivor with a compiler holding it in place is not a
  // gap.
  return value !== null && looksLikeNonce(value) ? value : undefined;
}

/**
 * `preload` is deliberately absent and must stay absent until somebody decides
 * to submit the domain. It is close to irreversible — removal from the browser
 * preload list takes months — and it is not a decision a utility function makes
 * on a service's behalf.
 */
export function securityHeaders(options: SecurityHeaderOptions = {}): Record<string, string> {
  const connect = ["'self'", ...(options.connectSrc ?? [])].join(" ");
  // `'unsafe-inline'` appears nowhere in this directive, in either branch, and
  // that is the whole point of the nonce. A nonce ADDS one specific inline script to
  // `'self'`; it never widens the directive to inline script in general.
  const script = options.scriptNonce ? `'self' 'nonce-${options.scriptNonce}'` : "'self'";
  const maxAge = options.hstsMaxAge ?? DEFAULT_HSTS_MAX_AGE;

  const headers: Record<string, string> = {
    "x-frame-options": "DENY",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    "permissions-policy": "geolocation=(), camera=(), microphone=()",
    "content-security-policy": [
      "default-src 'self'",
      `script-src ${script}`,
      // `style-src` keeps `'unsafe-inline'`: pages render `style="…"`
      // attributes throughout, which this directive governs. It is
      // a far smaller exposure than the script equivalent — a style attribute
      // cannot execute — and removing it would mean rewriting every page.
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data:",
      "font-src 'self' data:",
      `connect-src ${connect}`,
      // Explicit rather than relying on the worker-src -> child-src ->
      // script-src -> default-src fallback chain.
      "worker-src 'self'",
      "manifest-src 'self'",
      "base-uri 'self'",
      "object-src 'none'",
      // The one that closes clickjacking. `x-frame-options` above says the same
      // thing to older browsers; both are sent because neither covers
      // everything on its own.
      "frame-ancestors 'none'",
    ].join("; "),
  };

  if (maxAge > 0) {
    headers["strict-transport-security"] =
      `max-age=${maxAge}${options.hstsIncludeSubDomains ? "; includeSubDomains" : ""}`;
  }

  return headers;
}

/**
 * Applied to EVERY response, page and API alike — the breadth
 * `next.config.js`'s `source: "/:path*"` had.
 *
 * Returns a NEW Response rather than mutating one: a `Response` built from
 * `fetch` or handed back by an asset binding has immutable headers, and
 * mutating one throws at runtime rather than at review time.
 */
export function withSecurityHeaders(res: Response, headers: Record<string, string>): Response {
  const merged = new Headers(res.headers);
  // The carrier has done its job by the time anything calls this: the
  // nonce is already in `headers`, because the caller read it off this same
  // response. Deleting it UNCONDITIONALLY is deliberate — it means the internal
  // header cannot reach a client down any path, including the ones that carry
  // no nonce at all.
  merged.delete(SCRIPT_NONCE_HEADER);
  for (const [name, value] of Object.entries(headers)) {
    // `set`, not `append`: the site-wide policy overrides a handler that set
    // its own value, which is what Next's headers() hook did too. `append`
    // would emit two conflicting CSPs, and a browser then enforces BOTH —
    // intersecting them into something neither side intended.
    merged.set(name, value);
  }
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers: merged });
}

/**
 * One options object, one CSP, computed per response.
 *
 * WHAT THIS REPLACES. Without it each Worker writes the same four lines,
 * differing only in `connectSrc`.
 *
 * THE HAZARD IS STRUCTURAL, NOT COSMETIC, AND IT IS WHY THIS TAKES THE OPTIONS
 * RATHER THAN THE HEADERS. A hand-written copy builds a frozen constant from an options
 * object, then rebuilds the WHOLE options object inline in the nonce branch:
 *
 *   const SECURITY_HEADERS = securityHeaders({ connectSrc: [...] });
 *   ...
 *   nonce === undefined ? SECURITY_HEADERS : securityHeaders({ connectSrc: [...], scriptNonce: nonce })
 *
 * Written twice, so a fifth option added to the constant and forgotten in the
 * branch gives MOUNTED responses a different policy from unmounted ones —
 * silently, in the half of the traffic that carries an inline script. Copies
 * that agree today have nothing holding them there. Here the options are named once and the nonce is the only thing that
 * varies, so the divergence has nowhere to live.
 *
 * WHY IT RETURNS A FUNCTION. The call sites are `res => Response` wrappers
 * applied at the Worker's edge, and a one-argument wrapper is what stops a
 * route from being the one that forgets: with several return paths, the next
 * one somebody adds would get headers only if they remembered to pass the map
 * too.
 *
 * The `undefined` branch is not an optimisation to fold away: `securityHeaders`
 * treats a falsy `scriptNonce` as `'self'` alone, so passing the nonce through
 * unconditionally would be equivalent — but the explicit branch keeps the
 * default policy a single frozen object rather than rebuilding it per request,
 * which is CPU on a free-tier Worker (10ms/request) for no behavioural gain.
 */
export function nonceAwareHeaders(
  base: SecurityHeaderOptions = {},
): (res: Response) => Response {
  const frozen = securityHeaders(base);
  return (res: Response): Response => {
    const nonce = readScriptNonce(res);
    return withSecurityHeaders(
      res,
      // The `undefined` branch is EQUIVALENT and kept deliberately, so its
      // surviving mutant is expected: `securityHeaders` treats a falsy
      // `scriptNonce` as `'self'` alone, so passing it through unconditionally
      // would behave identically — at the cost of rebuilding the whole header
      // map on every nonce-free request, which is most of them. That is CPU on
      // a free-tier Worker (10ms/request) for no behavioural gain.
      nonce === undefined ? frozen : securityHeaders({ ...base, scriptNonce: nonce }),
    );
  };
}

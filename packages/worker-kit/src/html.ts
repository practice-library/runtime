// The HTML layer, replacing React.
//
// The intended caller renders server-side HTML with inline styles: no
// Tailwind, no design system, no hydration, and very little interactivity.
// React pays for none of that and costs all of it: a Next/React Worker bundle
// carries several `next-server` runtime variants, a font kit, a minifier, and
// can even ship react-dom DEVELOPMENT builds into production.
//
// So: template literals, and one escaping function that is actually applied.
// The tradeoff is stated honestly — JSX escapes by default and this does not,
// so `esc()` is a discipline rather than a guarantee. That is why every
// interpolation of caller- or database-supplied text in this codebase goes
// through it, and why `raw()` exists as a NAMED opt-out that shows up in a
// grep rather than as the silent default.

import { SCRIPT_NONCE_HEADER, createScriptNonce } from "./securityHeaders.js";

/** HTML-escape. Applied to every interpolation that is not `raw()`. */
export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/** Marks a string as already-safe HTML. Named so an audit can grep for it. */
export class Raw {
  constructor(readonly value: string) {}
}
export function raw(value: string): Raw {
  return new Raw(value);
}

/**
 * Tagged template that escapes every interpolation unless it is `Raw`.
 *
 * This is the piece that makes the discipline above enforceable rather than
 * remembered: `html\`<p>${userInput}</p>\`` is safe by construction, and the
 * only way to inject markup is to say `raw(...)` out loud.
 */
/**
 * One interpolated value, rendered.
 *
 * `false` is the only literal special-cased here, and that is deliberate:
 * `esc` already renders null and undefined as the empty string, so arms for
 * them would be a second definition of "nothing renders as nothing" — two
 * roads to one answer, which is exactly what a mutation run reports as
 * equivalent and a reader later reports as confusing. `false` earns its arm
 * because `esc(false)` is the string "false", and `${cond && html`...`}` is
 * how every conditional fragment in this service is written.
 */
function render(v: unknown): string {
  if (v instanceof Raw) return v.value;
  if (Array.isArray(v)) return v.map((x) => (x instanceof Raw ? x.value : esc(x))).join("");
  if (v === false) return "";
  return esc(v);
}

export function html(strings: TemplateStringsArray, ...values: unknown[]): Raw {
  // `reduce` with no seed starts at strings[0] and visits i = 1..n, so the
  // literal/value alternation falls out of the traversal. The hand-rolled loop
  // it replaces needed `?? ""` on both ends purely to satisfy
  // noUncheckedIndexedAccess — two fallbacks no template literal can reach,
  // which read as handled cases and were only unreachable code.
  return new Raw(strings.reduce((acc, part, i) => acc + render(values[i - 1]) + part));
}

const BASE_STYLE = `
  :root { color-scheme: light dark; }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: system-ui, -apple-system, "Segoe UI", sans-serif; line-height: 1.5; }
  a { color: inherit; }
  button { font: inherit; cursor: pointer; }
  button[disabled] { cursor: not-allowed; opacity: .55; }
  input { font: inherit; }
`;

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
export function page(options: PageOptions): string {
  // TRUTHY, not `!== undefined`, in all three places a script is tested here
  // and in `pageResponse` — `page({ script: "" })` emits no tag and a pinned
  // test says so. An empty script is not a script, so it
  // needs no nonce either.
  if (options.script && options.nonce === undefined) {
    throw new Error(
      "page(): `script` requires `nonce` - script-src carries no 'unsafe-inline'. Use pageResponse().",
    );
  }
  return `<!doctype html><html lang="en"><head>` +
    options.prelude.value +
    `<title>${esc(options.title)}</title><style>${BASE_STYLE}</style>` +
    (options.head ? options.head.value : "") +
    `</head>` +
    `<body>${options.body.value}` +
    // `esc` on the nonce is belt-and-braces: it is base64 from
    // `createScriptNonce` and cannot contain a quote. It is escaped anyway
    // because this is an attribute built by string concatenation, and the day
    // somebody passes a nonce from somewhere else is the day that matters.
    (options.script ? `<script nonce="${esc(options.nonce)}">${options.script}</script>` : "") +
    `</body></html>`;
}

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
export function pageResponse(options: Omit<PageOptions, "nonce">, init: ResponseInit = {}): Response {
  const nonce = options.script ? createScriptNonce() : undefined;
  const res = htmlResponse(page({ ...options, nonce }), init);
  if (nonce !== undefined) res.headers.set(SCRIPT_NONCE_HEADER, nonce);
  return res;
}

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
export function mergeHeaders(
  defaults: Record<string, string>,
  // `ResponseInit["headers"]` rather than the `HeadersInit` global: this file is
  // typechecked by consumers whose `lib` does not declare that name — such a
  // consumer's build fails with TS2304 on it — and the indexed
  // access says exactly the same thing using a type the file already depends on.
  init: ResponseInit["headers"]
): Record<string, string> {
  const merged: Record<string, string> = { ...defaults };
  new Headers(init ?? {}).forEach((value, name) => {
    merged[name] = value;
  });
  return merged;
}

export function htmlResponse(body: string, init: ResponseInit = {}): Response {
  return new Response(body, {
    ...init,
    headers: mergeHeaders({ "content-type": "text/html; charset=utf-8" }, init.headers),
  });
}

export function json(data: unknown, init: ResponseInit = {}): Response {
  return new Response(JSON.stringify(data), {
    ...init,
    headers: mergeHeaders({ "content-type": "application/json; charset=utf-8" }, init.headers),
  });
}

/**
 * 303, deliberately, not 302.
 *
 * Every redirect in this service follows either a GET or a form POST, and after a
 * POST the browser must switch to GET. 302's method handling is
 * implementation-defined and historically wrong; 303 says what is meant.
 */
export function redirect(to: string, init: ResponseInit = {}): Response {
  return new Response(null, {
    ...init,
    status: 303,
    headers: mergeHeaders({ location: to }, init.headers),
  });
}

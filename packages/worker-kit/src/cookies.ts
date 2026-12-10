// Cookies without `next/headers`.
//
// Three lines of parsing and one of serialisation, which is the whole of what
// the framework was providing here.

export function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return undefined;
}

export interface CookieOptions {
  maxAge?: number;
  path?: string;
  httpOnly?: boolean;
  secure?: boolean;
  sameSite?: "lax" | "strict" | "none";
  /**
   * The attribute that decides whether a session is ONE product or
   * several.
   *
   * Omitted, a cookie is **host-only**: set on `example.com`, it is not
   * sent to `farm.example.com`. That is the right default and it stays
   * the default — widening a session's reach is a decision, never a
   * convenience, so it has to be asked for by name.
   *
   * Set to `example.com`, the cookie reaches that host and every
   * subdomain under it. When several hosts share one registrable domain,
   * that is what makes this an option worth having rather than a hazard.
   */
  domain?: string;
}

/**
 * A `Set-Cookie` value.
 *
 * Defaults are the secure ones — httpOnly, secure, SameSite=Lax — because the
 * only cookie this service sets is a session token, and a default that has to be
 * remembered is a default that will be forgotten.
 */
export function serializeCookie(name: string, value: string, options: CookieOptions = {}): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  const domain = normaliseDomain(options.domain);
  // Before `Path`, which is the conventional order and the one every
  // `Set-Cookie` a reader has seen is written in.
  if (domain !== undefined) parts.push(`Domain=${domain}`);
  parts.push(`Path=${options.path ?? "/"}`);
  if (options.maxAge !== undefined) parts.push(`Max-Age=${options.maxAge}`);
  if (options.httpOnly !== false) parts.push("HttpOnly");
  if (options.secure !== false) parts.push("Secure");
  parts.push(`SameSite=${options.sameSite ?? "lax"}`);
  return parts.join("; ");
}

/**
 * `undefined` for anything that must not become a `Domain` attribute.
 *
 * An EMPTY domain is the case worth writing a function for: `Domain=` is
 * malformed, and a browser answers a malformed attribute by rejecting the
 * WHOLE cookie — so a blank environment variable would not widen a session,
 * it would silently sign everybody out. Absent and empty must therefore mean
 * the same thing, and that thing is host-only.
 *
 * A leading dot is stripped rather than passed through. RFC 6265 §5.2.3 says a
 * user agent must ignore one anyway, so `.example.com` and
 * `example.com` already behave identically; emitting one canonical form
 * means the two spellings cannot produce two different-looking headers for the
 * same actual behaviour.
 */
function normaliseDomain(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  return trimmed.startsWith(".") ? trimmed.slice(1) : trimmed;
}

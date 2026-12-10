export declare function readCookie(req: Request, name: string): string | undefined;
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
export declare function serializeCookie(name: string, value: string, options?: CookieOptions): string;

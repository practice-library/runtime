export interface RouteContext<Env> {
    req: Request;
    env: Env;
    params: Record<string, string>;
    url: URL;
}
export type Handler<Env> = (ctx: RouteContext<Env>) => Response | Promise<Response>;
export declare class Router<Env> {
    private readonly routes;
    add(method: string, pattern: string, handler: Handler<Env>): this;
    get(pattern: string, handler: Handler<Env>): this;
    post(pattern: string, handler: Handler<Env>): this;
    /**
     * Resolve a request.
     *
     * Returns `null` for no match so the caller decides what a 404 looks like —
     * this service answers HTML for a page miss and JSON for an API miss, and the
     * router should not be the thing that knows which.
     *
     * A path that matches a route's SHAPE but not its METHOD reports 405 rather
     * than 404, because those are different facts and a 404 on a POST sends
     * whoever is debugging it looking for a missing route that exists.
     *
     * `pattern` is the route AS DECLARED, `/items/:itemId` rather than
     * `/items/7f3a…`. Telemetry needs it and cannot derive it: writing the
     * resolved path into an analytics dataset means one distinct value PER ID,
     * which turns "how often does this route fail" from one grouped row into a scan over unbounded cardinality. The router is the only
     * thing that knows which of its patterns matched, so it is the only place
     * this can come from.
     */
    match(req: Request, url: URL): {
        handler: Handler<Env>;
        params: Record<string, string>;
        pattern: string;
    } | 405 | null;
    /**
     * The methods this router would accept for `url`, in declaration order.
     * Empty when no route's SHAPE matches — i.e. when `match()` returns `null`
     * rather than `405`.
     *
     * WITHOUT THIS, A 405 FROM THIS ROUTER CANNOT BE
     * SPEC-COMPLIANT. RFC 9110 §15.5.6: *"The origin server MUST generate an
     * Allow header field in a 405 response containing a list of the target
     * resource's currently supported methods."* `match()` collapses that list to
     * the bare number `405`, so a caller has nothing to build the header from.
     *
     * ADDITIVE ON PURPOSE. Callers compare `match()`'s `405` sentinel by
     * identity (`matched === 405`), so widening its return type would break
     * them. A second method costs nothing and each consumer can adopt it when
     * it touches that path.
     */
    allowedMethods(url: URL): string[];
    /**
     * Every registered route, as declared — `{method, pattern}` in registration
     * order, `pattern` already run through `normalize()` (so `/account` and
     * `account` read identically, matching what `match()`'s own `pattern` field
     * reports).
     *
     * The reason this exists rather than a caller re-deriving it: a
     * route-completeness test that has to `readFileSync` its own Worker source
     * and regex-scan the raw source for
     * `.get("literal", ...)` calls, because the route table was private and
     * there is no other way to ask "what did the router actually register",
     * breaks under mutation testing. Under Stryker's instrumentation every string
     * literal is rewritten into a `stryMutAct_N(...) ? "" : (...)` ternary
     * printed on one collapsed line, so such a regex — anchored to `^\s*\.` and a
     * bare quoted literal — stops matching almost every route, and an assertion
     * shaped like `toEqual([])` then passes silently on an empty extraction. The
     * mutation score for the route table would measure nothing.
     *
     * Introspecting the real object sidesteps the whole class: there is no
     * source text to parse, so there is nothing for an instrumentation pass to
     * disturb.
     */
    list(): Array<{
        method: string;
        pattern: string;
    }>;
}

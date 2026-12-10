// The router, replacing Next's file-system routing.
//
// Next's router solves a much harder problem than a small Worker has (nested
// layouts, streaming, RSC payloads, parallel routes) and charges for the
// solution in bundle size on every request. This is the subset such a Worker
// actually uses.
//
// Patterns look like `/items/:itemId/parts/:partId`. No wildcards, no optional
// segments, no regex in route definitions — if a future route needs those,
// add them here deliberately rather than discovering that the router quietly
// supports something nobody reviewed.

export interface RouteContext<Env> {
  req: Request;
  env: Env;
  params: Record<string, string>;
  url: URL;
}

export type Handler<Env> = (ctx: RouteContext<Env>) => Response | Promise<Response>;

interface Route<Env> {
  method: string;
  /** The pattern as declared, e.g. `/items/:itemId`. See `match()`. */
  pattern: string;
  segments: string[];
  handler: Handler<Env>;
}

export class Router<Env> {
  private readonly routes: Route<Env>[] = [];

  add(method: string, pattern: string, handler: Handler<Env>): this {
    this.routes.push({ method, pattern: normalize(pattern), segments: split(pattern), handler });
    return this;
  }

  get(pattern: string, handler: Handler<Env>): this {
    return this.add("GET", pattern, handler);
  }
  post(pattern: string, handler: Handler<Env>): this {
    return this.add("POST", pattern, handler);
  }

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
  match(
    req: Request,
    url: URL,
  ): { handler: Handler<Env>; params: Record<string, string>; pattern: string } | 405 | null {
    const parts = split(url.pathname);
    let shapeMatched = false;
    for (const route of this.routes) {
      const params = matchSegments(route.segments, parts);
      if (!params) continue;
      shapeMatched = true;
      if (route.method !== req.method) continue;
      return { handler: route.handler, params, pattern: route.pattern };
    }
    return shapeMatched ? 405 : null;
  }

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
  allowedMethods(url: URL): string[] {
    const parts = split(url.pathname);
    const methods: string[] = [];
    for (const route of this.routes) {
      if (!matchSegments(route.segments, parts)) continue;
      if (!methods.includes(route.method)) methods.push(route.method);
    }
    return methods;
  }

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
  list(): Array<{ method: string; pattern: string }> {
    return this.routes.map((r) => ({ method: r.method, pattern: r.pattern }));
  }
}

/**
 * The pattern in one canonical spelling, so `/account` and `account` (both of
 * which `add()` accepts, because `split` discards empty segments) do not become
 * two different values in a telemetry dataset that groups by it.
 */
function normalize(pattern: string): string {
  return `/${split(pattern).join("/")}`;
}

function split(path: string): string[] {
  return path.split("/").filter(Boolean);
}

function matchSegments(pattern: string[], actual: string[]): Record<string, string> | null {
  if (pattern.length !== actual.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < pattern.length; i++) {
    const p = pattern[i] as string;
    const a = actual[i] as string;
    if (p.startsWith(":")) {
      //
      // `=== null` and not `!value`, which is what this used to say. Under a
      // falsiness check the decoder's failure path was an EQUIVALENT mutant:
      // emptying its catch returns undefined, and `!undefined` reaches the same
      // `return null`, so nothing could ever observe whether the guard ran. The
      // strict comparison makes a malformed escape reach `params` as undefined
      // and MATCH, which a test can see. Same behaviour, now provable.
      const value = decodeParam(a);
      if (value === null) return null;
      params[p.slice(1)] = value;
      continue;
    }
    if (p !== a) return null;
  }
  return params;
}

/**
 * A route parameter, decoded — or `null` when a malformed percent-escape makes
 * it undecodable. `decodeURIComponent` throws on those, and a 404 beats a 500.
 *
 * It used to also refuse a param that "decodes to nothing", which cannot
 * happen: `decodeURIComponent` substitutes escapes and never shortens a
 * non-empty string to empty (measured — `%00` is one NUL character, not zero
 * characters), and `split` has already dropped genuinely empty segments. That
 * branch was unreachable, so it is deleted rather than tested around.
 */
function decodeParam(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

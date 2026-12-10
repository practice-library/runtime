// The route inventory, derived from the router.
//
// A service that left Next can generate its route table from its
// `service/api/**/route.ts` tree and hold it to that tree with a drift test.
// Without this file such a generator emits the inventory TWICE: once as
// `.add()` calls and once as a literal for the test to read. Two renderings of one list agree only until an edit
// touches one of them; deriving the inventory from `Router.list()` leaves the
// registrations as the only source of truth, which is the reason `list()`
// exists.
//
// `file` is Next's own mapping run backwards — `/api/a/:id` ->
// `service/api/a/[id]/route.ts` — because such services keep Next's layout after they
// leave Next, and the drift test compares against that layout.

export interface RegisteredRoute {
  path: string;
  methods: string[];
  file: string;
}

/** Anything that can report its registrations — `Router` is the one caller. */
export interface RouteLister {
  list(): Array<{ method: string; pattern: string }>;
}

/** `/api/a/:id` with root `service` -> `service/api/a/[id]/route.ts`. The caller names the root of its own route tree. */
export function nextRouteFile(pattern: string, root: string): string {
  return `${root}${pattern.replace(/:(\w+)/g, "[$1]")}/route.ts`;
}

/** One row per pattern, methods in registration order, in first-registration order. */
export function registeredRoutes(router: RouteLister, root: string): RegisteredRoute[] {
  const byPath = new Map<string, RegisteredRoute>();
  for (const { method, pattern } of router.list()) {
    let row = byPath.get(pattern);
    if (!row) byPath.set(pattern, (row = { path: pattern, methods: [], file: nextRouteFile(pattern, root) }));
    if (!row.methods.includes(method)) row.methods.push(method);
  }
  return [...byPath.values()];
}

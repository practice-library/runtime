import { json } from "./html.js";

/**
 * A route handler as a guarded route writes one.
 *
 * `Request`, not `NextRequest`: only `req.headers.get(...)` is ever called by
 * the predicate, and the same is true one level up.
 */
export type GuardedHandler = (req: Request) => Promise<Response>;

/**
 * Wraps a handler so it runs only for an authorized caller.
 *
 * WHY A WRAPPER RATHER THAN ANOTHER COPY OF THE `if`. With the machine secret
 * COMPARISON in one place, the three-line CALL of it is still repeated in
 * every handler:
 *
 *     if (!isAuthorizedCronRequest(req)) {
 *       return json({ error: "unauthorized" }, { status: 401 });
 *     }
 *
 * Thirty copies of a check is thirty chances to write the thirty-first route
 * without one, and a missing guard on a sensitive route is easy for a sweep
 * to miss. A wrapper makes the guard
 * part of the handler's TYPE: `export const GET = withCronAuth(...)` cannot be
 * written without it, where `export async function GET` silently can.
 *
 * The predicate is INJECTED rather than imported, for the same reason a
 * secret comparison takes its secret as a parameter: this package is a Workers
 * kit and must not reach into `process.env`. Each service binds its own
 * predicate once.
 *
 * The 401 body is `{ error: "unauthorized" }` and nothing more. OPERATOR-facing
 * routes that want to report WHY should keep their own shape; a webhook or cron endpoint's
 * caller is a machine, and any extra detail there is a gift to a scanner.
 */
export function machineGuarded(
  isAuthorized: (req: Request) => boolean,
  handler: GuardedHandler,
): GuardedHandler {
  return async (req: Request) => {
    if (!isAuthorized(req)) return json({ error: "unauthorized" }, { status: 401 });
    return handler(req);
  };
}

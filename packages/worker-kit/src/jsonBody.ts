// JSON body parse + the `{ error, details? }` envelope.
//
// A never-throw `safeParse` wrapper, so a malformed body is a 400 rather than
// an unhandled exception (an unguarded `schema.parse(await req.json())` is the
// concrete case it prevents). The wire contract is `{ error, details? }`.
//
// WHY IT LIVES HERE, not in the service: routing/escaping/cookies were already
// this package's job, and reading a JSON body against a schema is the same
// kind of thing — no session, no scope, no product — with more than one
// caller.
//
// WHAT STAYS OUT: HMAC-verified webhooks. Those need the raw body bytes,
// not `req.json()`. A payment processor's signed webhook is the usual case.

import { json } from "./html.js";
import type { ZodError, ZodTypeAny, output as ZodOutput } from "zod";

export function errorResponse(status: number, message: string, details?: unknown) {
  return json({ error: message, ...(details !== undefined ? { details } : {}) }, { status });
}

function zodErrorResponse(error: ZodError) {
  return errorResponse(400, "Invalid request body", error.flatten().fieldErrors);
}

export type ParsedBody<T> = { ok: true; data: T } | { ok: false; response: Response };

/**
 * Reads and validates a request's JSON body against a zod schema, never
 * throwing — a malformed JSON body or a schema mismatch becomes a clean
 * 400 response instead of an unhandled exception.
 *
 * INFERS FROM THE SCHEMA AND RETURNS ITS **OUTPUT** TYPE, and the distinction
 * is not academic. The first signature was `<T>(req, schema: ZodType<T>)`.
 * In zod v3 `ZodType` is `ZodType<Output, Def, Input = Output>`, so writing
 * `ZodType<T>` pins Input === Output === T. Every schema using `.default()`
 * has Input ≠ Output — the field is omittable going in and always present
 * coming out — so it could not satisfy that constraint, and T degraded to
 * include `undefined` on exactly the fields a default was meant to guarantee.
 *
 * For example, `kind: z.enum(["a", "b"]).default("a")` parsed
 * as `"a" | "b" | undefined`, and
 * `dueAt: z.string().nullable().default(null)` as `string | null | undefined`,
 * failing at the call sites that consume them. The values were correct at
 * runtime — `.default()` works — only the TYPE was wrong, which is the worse
 * failure: it pushes callers toward `??` fallbacks and non-null assertions
 * that paper over a defaulted field.
 */
export async function parseJsonBody<S extends ZodTypeAny>(
  req: Request,
  schema: S,
): Promise<ParsedBody<ZodOutput<S>>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return { ok: false, response: errorResponse(400, "Invalid JSON body") };
  }
  const result = schema.safeParse(body);
  if (!result.success) {
    return { ok: false, response: zodErrorResponse(result.error) };
  }
  return { ok: true, data: result.data };
}

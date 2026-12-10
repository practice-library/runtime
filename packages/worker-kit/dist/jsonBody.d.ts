import type { ZodTypeAny, output as ZodOutput } from "zod";
export declare function errorResponse(status: number, message: string, details?: unknown): Response;
export type ParsedBody<T> = {
    ok: true;
    data: T;
} | {
    ok: false;
    response: Response;
};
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
export declare function parseJsonBody<S extends ZodTypeAny>(req: Request, schema: S): Promise<ParsedBody<ZodOutput<S>>>;

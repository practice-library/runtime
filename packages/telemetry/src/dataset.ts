// The schema half: named fields onto Analytics Engine's positional slots.
//
// WHY THIS IS NOT A ONE-LINE WRAPPER AROUND `writeDataPoint`.
//
// Analytics Engine does not store field names. A data point is `index1`,
// `blob1 … blob20` and `double1 … double20`, and the SQL API reads them back by
// those names and nothing else. So the moment two call sites write the same
// dataset in a different order, the dataset is corrupt in a way NOTHING
// reports: every row parses, every query returns numbers, and `blob3` means
// "route" for half the rows and "outcome" for the other half. There is no
// migration to fix it afterwards — the rows are immutable and expire on their
// own three months later.
//
// That is the same class of failure this repo has already paid for twice: the
// `app_error` fingerprint that collided across apps until `app` was folded in,
// and the five rate-limit tables carrying one shape behind five near-identical
// functions. Both were "everyone writes the same thing slightly differently".
//
// So slot order is DECLARED ONCE per dataset, in `schemas.ts`, and no call site
// ever passes an array. `write()` takes an object with names, and this module
// is the only thing that knows a name is `blob3`. It follows that the SQL to
// read a dataset can be GENERATED from the same declaration (`sql.ts`) — which
// is the whole reason to bother: a dataset nobody can query is worse than a
// table nobody prunes.

/**
 * The runtime's dataset binding, structurally.
 *
 * Declared here rather than imported from `@cloudflare/workers-types` so this
 * module can be tested with a plain object and used from a Next/OpenNext app
 * that does not carry the Workers types in its own `tsconfig`.
 *
 * `writeDataPoint` returns `void` and does NOT throw on a rejected point: the
 * runtime hands the data point off and the pipeline decides later whether to
 * keep it. Everything in `limits.ts` exists because of that sentence.
 */
export interface AnalyticsEngineLike {
  writeDataPoint(point: {
    indexes?: string[];
    blobs?: (string | null)[];
    doubles?: number[];
  }): void;
}

export interface DatasetSchema<B extends string, D extends string, OD extends string = never> {
  /** The `dataset` name in wrangler.jsonc — what the SQL API's FROM clause names. */
  readonly dataset: string;
  /** What `index1` holds. AE samples by this, so it must be low-cardinality. */
  readonly index: string;
  /** `blob1 … blobN`, in order. Order is the contract; appending is safe, reordering is not. */
  readonly blobs: readonly B[];
  /** `double1 … doubleN`, in order. Same contract. Every writer must supply all of these. */
  readonly doubles: readonly D[];
  /**
   * Doubles APPENDED after writers already existed, which a writer may
   * omit.
   *
   * WHY THIS EXISTS. This file's own header promises that "APPENDING a field is
   * safe (old rows read `null`)" — and that is true of the DATA. It was not true
   * of the TYPE: `EventFor` demanded every double, so appending one slot broke
   * every existing writer at compile time. Four apps write `easyly_requests`;
   * adding a field for one of them made the other three fail to build, which
   * turns a safe append into a fleet-wide edit and pushes people toward the
   * genuinely unsafe alternative of reusing a slot.
   *
   * These occupy the slots AFTER `doubles`, always — which is precisely the
   * append-safe position, so the type and the data contract now say the same
   * thing.
   *
   * A writer that omits one gets `0`, exactly as `toDataPoint` already coerced
   * any absent double. Nothing changes at runtime; the type stops lying.
   */
  readonly optionalDoubles?: readonly OD[];
}

/**
 * The event a caller writes: every blob and required double by name, plus any
 * appended optional doubles.
 */
export type EventFor<S> = S extends DatasetSchema<infer B, infer D, infer OD>
  ? { index: string } & Record<B, string | null> & Record<D, number> & Partial<Record<OD, number>>
  : never;

/**
 * Every double slot in order — required first, appended after.
 *
 * One definition, used by the writer (`toDataPoint`) and the reader
 * (`selectList`) alike, because those two agreeing is the entire reason this
 * package exists.
 */
export function allDoubles<B extends string, D extends string, OD extends string>(
  schema: DatasetSchema<B, D, OD>,
): readonly string[] {
  return [...schema.doubles, ...(schema.optionalDoubles ?? [])];
}

/**
 * Declare a dataset.
 *
 * Refuses at MODULE LOAD, not at write time, when a schema exceeds what AE
 * accepts — a schema is a constant, so a bad one is a bug in the build and
 * should never reach a request. `assertUniqueModuleKeys` in the host app's router
 * is the same idea for the same reason.
 */
export function defineDataset<B extends string, D extends string, OD extends string = never>(
  schema: DatasetSchema<B, D, OD>,
): DatasetSchema<B, D, OD> {
  if (schema.blobs.length > MAX_BLOBS) {
    throw new Error(`${schema.dataset}: ${schema.blobs.length} blobs, Analytics Engine takes ${MAX_BLOBS}`);
  }
  // The COMBINED list, because AE counts slots and does not care which of them
  // a writer is allowed to omit.
  const doubles = allDoubles(schema);
  if (doubles.length > MAX_DOUBLES) {
    throw new Error(`${schema.dataset}: ${doubles.length} doubles, Analytics Engine takes ${MAX_DOUBLES}`);
  }
  if (new Set(schema.blobs).size !== schema.blobs.length) {
    throw new Error(`${schema.dataset}: duplicate blob name — a name maps to exactly one slot`);
  }
  if (new Set(doubles).size !== doubles.length) {
    // Catches a name appearing in BOTH lists, which would silently give it two
    // slots and make the read-back ambiguous.
    throw new Error(`${schema.dataset}: duplicate double name — a name maps to exactly one slot`);
  }
  return schema;
}

// ------------------------------------------------------------------- limits
//
// Cloudflare's own, read from the limits page on 2026-08-23 rather than
// remembered: https://developers.cloudflare.com/analytics/analytics-engine/limits/
//
// They are here as named constants because the failure mode is silence. A data
// point over any of these is dropped by the pipeline — the Worker sees no
// error, no exception, no return value, and the row simply never appears in a
// query hours later. Enforcing them in front of the call turns "the dashboard
// is mysteriously empty" into a truncation you can see in a test.

/** `blob1 … blob20`. */
export const MAX_BLOBS = 20;
/** `double1 … double20`. */
export const MAX_DOUBLES = 20;
/** `index1`, and there is only one. */
export const MAX_INDEX_BYTES = 96;
/** Total across every blob on one data point (raised from 5 KB, 2025-06-20). */
export const MAX_BLOB_BYTES = 16 * 1024;
/** Per Worker invocation, across every dataset. */
export const MAX_POINTS_PER_INVOCATION = 250;

const encoder = new TextEncoder();

/** UTF-8 length, because every AE limit is in BYTES and none is in characters. */
export function byteLength(s: string): number {
  return encoder.encode(s).length;
}

/**
 * Truncate to a byte budget WITHOUT splitting a character.
 *
 * A naive `slice(0, 96)` is wrong twice over: it counts characters, so a route
 * carrying Devanagari or an emoji passes a check it should fail, and cutting a
 * byte array at 96 can land mid-sequence and produce a replacement character
 * in the middle of an index key — which silently becomes a SECOND index value
 * and doubles the sampling groups.
 *
 * This service fleet serves Hindi and Punjabi surfaces, so
 * that is not a theoretical alphabet.
 */
export function truncateBytes(s: string, max: number): string {
  // TWO EQUIVALENT MUTANTS LIVE ON THE NEXT LINE, DELIBERATELY UNSUPPRESSED
  // Stryker turns `<=` into `<`, and the whole condition into `false`.
  // Neither is killable, because the loop below REPRODUCES `s` exactly whenever
  // it fits — it only ever breaks when a code point would exceed `max`. So the
  // early return is a shortcut, not a behaviour. Checked rather than reasoned:
  // both forms were run over "", "a", "abc", Devanagari, emoji and a 64-byte
  // string against maxes of 0, 1, 3, 12, 15, 64 and 1000, and agreed on every
  // pair. It stays because rebuilding a 16 KB blob character by character to
  // return it unchanged is the wrong thing to do on every request.
  if (byteLength(s) <= max) return s;
  let out = "";
  let used = 0;
  // Iterating the string yields whole code points, so a surrogate pair is never
  // split; a grapheme cluster still can be, which changes nothing about
  // validity.
  for (const ch of s) {
    const n = byteLength(ch);
    if (used + n > max) break;
    out += ch;
    used += n;
  }
  return out;
}

// The writing half — and the reason this is not `env.TELEMETRY.writeDataPoint`.
//
// THREE THINGS STAND BETWEEN A CALL SITE AND A DROPPED DATA POINT:
//
// 1. **The binding may not be there.** Off-Workers (vitest, a local script, a
//    Next route rendered on Node) there is no `env` at all, and reading one
//    THROWS rather than returning undefined — the sibling package's
//    `binding()` header documents that at length. Telemetry that throws is
//    worse than no telemetry: it turns an observability nicety into a 500. So
//    an absent binding yields a sink that does nothing and says so.
//
// 2. **An oversized point is dropped in SILENCE.** No throw, no return value,
//    no log. The row simply never appears when somebody queries three hours
//    later, and the obvious conclusion — "the telemetry isn't wired up" — is
//    wrong, which costs a session. Every limit is enforced here, in front of
//    the call, where a test can see it.
//
// 3. **250 data points per invocation is a real ceiling.** A loop that writes
//    one point per row of a batch reaches it. Past 250 the runtime drops the
//    rest, again silently, so the sink counts its own writes and reports the
//    overflow instead.
//
// The sink NEVER THROWS, for the same reason `@practice-library/error-capture` never
// does: a failure to record a fact must not become the failure it was
// recording.

import {
  MAX_BLOB_BYTES,
  MAX_INDEX_BYTES,
  MAX_POINTS_PER_INVOCATION,
  byteLength,
  truncateBytes,
  type AnalyticsEngineLike,
  type DatasetSchema,
  type EventFor,
  allDoubles,
} from "./dataset.js";

export type WriteOutcome =
  /** Handed to the runtime. */
  | { written: true; truncated: string[] }
  /** Not written, with the reason a human needs. */
  | { written: false; reason: "unbound" | "budget" | "threw"; detail?: string };

export interface Sink<S extends DatasetSchema<string, string, string>> {
  write(event: EventFor<S>): WriteOutcome;
  /** How many points this sink has handed over. Exposed for the budget test. */
  count(): number;
}

/**
 * A sink for one dataset.
 *
 * `dataset` is `AnalyticsEngineLike | null | undefined` rather than being
 * looked up here, and that split is copied deliberately from
 * `/bindings.ts`: a plain Worker is handed `env` by the runtime and
 * an OpenNext app must call `getCloudflareContext()`, so a package that picked
 * one would be silently wrong in the other. Each app supplies its own lookup;
 * this holds the half that is identical.
 */
export function sink<S extends DatasetSchema<string, string, string>>(
  schema: S,
  dataset: AnalyticsEngineLike | null | undefined,
): Sink<S> {
  let written = 0;

  return {
    count: () => written,
    write(event) {
      if (!dataset) return { written: false, reason: "unbound" };
      if (written >= MAX_POINTS_PER_INVOCATION) {
        return {
          written: false,
          reason: "budget",
          detail: `${MAX_POINTS_PER_INVOCATION} data points already written this invocation`,
        };
      }
      try {
        const point = toDataPoint(schema, event);
        dataset.writeDataPoint(point.point);
        written += 1;
        return { written: true, truncated: point.truncated };
      } catch (err) {
        return { written: false, reason: "threw", detail: err instanceof Error ? err.message : String(err) };
      }
    },
  };
}

/**
 * Map a named event onto positional slots, enforcing every limit.
 *
 * Exported because it is the part worth testing directly: the mapping IS the
 * contract, and a test that goes through a fake binding proves less about slot
 * order than one that reads the array.
 *
 * A missing blob becomes `null` rather than `""`. AE stores both, and the SQL
 * API can tell them apart — `""` says "this request had no route", `null` says
 * "this writer did not report one", and collapsing them loses the difference
 * exactly where somebody is trying to work out whether instrumentation is
 * missing or the value genuinely was empty. A missing double becomes 0,
 * because AE has no null double.
 */
export function toDataPoint<S extends DatasetSchema<string, string, string>>(
  schema: S,
  event: EventFor<S>,
): { point: { indexes: string[]; blobs: (string | null)[]; doubles: number[] }; truncated: string[] } {
  const e = event as unknown as Record<string, unknown>;
  const truncated: string[] = [];

  const rawIndex = String(e.index ?? "");
  const index = truncateBytes(rawIndex, MAX_INDEX_BYTES);
  if (index !== rawIndex) truncated.push("index");

  const blobs: (string | null)[] = [];
  // The 16 KB ceiling is on the SUM, so the budget is spent left to right: the
  // fields a schema declares FIRST are the ones that survive a large payload.
  // That ordering is a design instruction to whoever writes a schema — put the
  // identity first and the free-form detail last — and `schemas.ts` follows it.
  let budget = MAX_BLOB_BYTES;
  for (const name of schema.blobs) {
    const v = e[name];
    if (v === undefined || v === null) {
      blobs.push(null);
      continue;
    }
    const s = String(v);
    if (byteLength(s) <= budget) {
      blobs.push(s);
      budget -= byteLength(s);
      continue;
    }
    const cut = truncateBytes(s, budget);
    blobs.push(cut);
    budget -= byteLength(cut);
    truncated.push(name);
  }

  const doubles: number[] = [];
  for (const name of allDoubles(schema)) {
    const v = e[name];
    // NaN and Infinity are not storable and would be dropped with the whole
    // point, taking the other nineteen fields with them. Zero is the honest
    // stand-in for "this measurement did not happen".
    // ONE EQUIVALENT MUTANT ON THE NEXT LINE: `typeof v === "number"`
    // is redundant given `Number.isFinite(v)`, which does not coerce — probed
    // across numbers, NaN, Infinity, numeric strings, null, booleans, objects
    // and a boxed Number, and the two forms agreed on every one. The typeof
    // check stays because it states the intent that the value must BE a number,
    // rather than leaving a reader to recall that `Number.isFinite` is the
    // non-coercing one.
    doubles.push(typeof v === "number" && Number.isFinite(v) ? v : 0);
  }

  return { point: { indexes: [index], blobs, doubles }, truncated };
}

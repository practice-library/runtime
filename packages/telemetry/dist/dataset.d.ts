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
export type EventFor<S> = S extends DatasetSchema<infer B, infer D, infer OD> ? {
    index: string;
} & Record<B, string | null> & Record<D, number> & Partial<Record<OD, number>> : never;
/**
 * Every double slot in order — required first, appended after.
 *
 * One definition, used by the writer (`toDataPoint`) and the reader
 * (`selectList`) alike, because those two agreeing is the entire reason this
 * package exists.
 */
export declare function allDoubles<B extends string, D extends string, OD extends string>(schema: DatasetSchema<B, D, OD>): readonly string[];
/**
 * Declare a dataset.
 *
 * Refuses at MODULE LOAD, not at write time, when a schema exceeds what AE
 * accepts — a schema is a constant, so a bad one is a bug in the build and
 * should never reach a request. `assertUniqueModuleKeys` in the host app's router
 * is the same idea for the same reason.
 */
export declare function defineDataset<B extends string, D extends string, OD extends string = never>(schema: DatasetSchema<B, D, OD>): DatasetSchema<B, D, OD>;
/** `blob1 … blob20`. */
export declare const MAX_BLOBS = 20;
/** `double1 … double20`. */
export declare const MAX_DOUBLES = 20;
/** `index1`, and there is only one. */
export declare const MAX_INDEX_BYTES = 96;
/** Total across every blob on one data point (raised from 5 KB, 2025-06-20). */
export declare const MAX_BLOB_BYTES: number;
/** Per Worker invocation, across every dataset. */
export declare const MAX_POINTS_PER_INVOCATION = 250;
/** UTF-8 length, because every AE limit is in BYTES and none is in characters. */
export declare function byteLength(s: string): number;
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
export declare function truncateBytes(s: string, max: number): string;

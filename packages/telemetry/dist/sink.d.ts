import { type AnalyticsEngineLike, type DatasetSchema, type EventFor } from "./dataset.js";
export type WriteOutcome = 
/** Handed to the runtime. */
{
    written: true;
    truncated: string[];
}
/** Not written, with the reason a human needs. */
 | {
    written: false;
    reason: "unbound" | "budget" | "threw";
    detail?: string;
};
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
export declare function sink<S extends DatasetSchema<string, string, string>>(schema: S, dataset: AnalyticsEngineLike | null | undefined): Sink<S>;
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
export declare function toDataPoint<S extends DatasetSchema<string, string, string>>(schema: S, event: EventFor<S>): {
    point: {
        indexes: string[];
        blobs: (string | null)[];
        doubles: number[];
    };
    truncated: string[];
};

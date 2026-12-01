export declare const GENERATED = "generated";
export declare const BUNDLE_FILE = "generated/bundle.json";
export declare const PROVENANCE_FILE = "generated/generated.json";
export interface Fault {
    /** The part, relative to the package folder. */
    readonly file: string;
    /** The JSON pointer of the value at fault ("/" for the whole part). */
    readonly path: string;
    /** The JSON Schema keyword that refused it, or "rule" for a rule held as code, or "parse", "missing" or "type". */
    readonly keyword: string;
    readonly message: string;
}
export declare const formatFault: (f: Fault) => string;
export declare const isObject: (v: unknown) => v is Record<string, unknown>;
/** UTF-16 code-unit order. */
export declare function cCompare(a: string, b: string): number;
/**
 * The value with its object keys sorted at every depth, in UTF-16 code-unit order. A plain object enumerates integer-like keys ("2", "10")
 * first and in numeric order whatever order they were inserted in, so each sorted object is a view whose own keys are listed
 * in `cCompare` order; `JSON.stringify` and `Object.keys` read that order.
 */
export declare function sortKeys(v: unknown): unknown;

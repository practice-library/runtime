import type { Fault } from "./pure.js";
export interface Parts {
    readonly registration: unknown;
    readonly wording?: unknown;
    readonly facts?: unknown;
    /** The input files present, relative to the package folder. */
    readonly inputs: readonly string[];
}
/** Reads and checks every present part of the package folder; the parts are returned only when there is no fault. */
export declare function readParts(dir: string): {
    faults: Fault[];
    parts?: Parts;
};
/** The two files `gen` writes, as text, from parts that passed the checks. */
export declare function generate(dir: string, parts: Parts): {
    bundle: string;
    provenance: string;
};
/** Writes the two generated files into `<dir>/generated/`; nothing else. */
export declare function write(dir: string, files: {
    bundle: string;
    provenance: string;
}): void;
/** The generated files that are missing or differ from `files`, relative to the package folder. */
export declare function stale(dir: string, files: {
    bundle: string;
    provenance: string;
}): string[];

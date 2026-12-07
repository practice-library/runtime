// The part of the library that touches no file: the names of the generated files, the shape of a fault and its line,
// and the key sorting the generated files are written with. This is the package's entry point (`exports`); the checks and
// the generator that read and write files are reached through the command `practice-pack`.

export const GENERATED = "generated";
export const BUNDLE_FILE = `${GENERATED}/bundle.json`;
export const PROVENANCE_FILE = `${GENERATED}/generated.json`;

export interface Fault {
  /** The part, relative to the package folder. */
  readonly file: string;
  /** The JSON pointer of the value at fault ("/" for the whole part). */
  readonly path: string;
  /** The JSON Schema keyword that refused it, or "rule" for a rule held as code, or "parse", "missing" or "type". */
  readonly keyword: string;
  readonly message: string;
}

export const formatFault = (f: Fault): string => `${f.file} ${f.path} ${f.keyword}: ${f.message}`;

export const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** UTF-16 code-unit order. */
export function cCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The value with its object keys sorted at every depth, in UTF-16 code-unit order. A plain object enumerates integer-like keys ("2", "10")
 * first and in numeric order whatever order they were inserted in, so each sorted object is a view whose own keys are listed
 * in `cCompare` order; `JSON.stringify` and `Object.keys` read that order.
 */
export function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (isObject(v)) {
    const keys = Object.keys(v).sort(cCompare);
    return new Proxy(Object.fromEntries(keys.map((k) => [k, sortKeys(v[k])])), { ownKeys: () => keys });
  }
  return v;
}

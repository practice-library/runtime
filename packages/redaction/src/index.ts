// The redactor of the redaction set. It reads the one list, redaction-set.json, and returns a copy of a value in which every
// listed field (at any depth, without regard to case), every listed key path and every text matching a listed pattern is replaced
// by the marker. The list is data: nothing the list names is written in this file.
//
// It never throws. On an internal error it returns the marker alone, a value that holds nothing of the input, so a caller that sends
// the result onward sends no raw value (fail closed). The caller's side of that rule belongs to the caller.

import list from "../redaction-set.json" with { type: "json" };

interface Compiled {
  readonly marker: string;
  readonly fields: ReadonlySet<string>;
  readonly paths: ReadonlySet<string>;
  readonly patterns: readonly RegExp[];
}

/**
 * The longest string the redactor runs a pattern on. A longer string is returned as the marker alone, so no pattern is ever run on
 * an input long enough to make a pattern slow (the email pattern is quadratic on a long string with no "@"). The ceiling the bound
 * must stay under is a ceiling that a test may supply.
 */
export const MAX_STRING_LENGTH = 10000;

/**
 * The deepest container the redactor walks: the value passed to `redact` is at depth 0 and each object key and each array item is one
 * deeper. A container below this depth is replaced by the marker, so a deeply nested input cannot exhaust the stack.
 */
export const MAX_DEPTH = 32;

/**
 * The most items of one array the redactor keeps. The items past it are dropped and the marker is appended as the last element, so an
 * array of any length gives a result of at most this length plus one.
 */
export const MAX_ARRAY_LENGTH = 1000;

let compiled: Compiled | undefined;

function compile(): Compiled {
  if (compiled === undefined) {
    compiled = {
      marker: list.marker,
      fields: new Set(list.fields.map((f) => f.toLowerCase())),
      paths: new Set(list.paths.map((p) => p.toLowerCase())),
      patterns: list.patterns.map((p) => new RegExp(p.regex, "g")),
    };
  }
  return compiled;
}

function redactString(text: string, set: Compiled): string {
  if (text.length > MAX_STRING_LENGTH) return set.marker;
  let out = text;
  for (const re of set.patterns) out = out.replace(re, set.marker);
  return out;
}

function walk(value: unknown, path: string, seen: WeakSet<object>, set: Compiled, depth: number): unknown {
  if (typeof value === "string") return redactString(value, set);
  if (typeof value !== "object" || value === null) return value;
  if (value instanceof Date) return value;
  if (depth > MAX_DEPTH || seen.has(value)) return set.marker;
  seen.add(value);
  try {
    if (Array.isArray(value)) {
      const kept = value.length > MAX_ARRAY_LENGTH ? value.slice(0, MAX_ARRAY_LENGTH) : value;
      const items = kept.map((item) => walk(item, path, seen, set, depth + 1));
      return value.length > MAX_ARRAY_LENGTH ? [...items, set.marker] : items;
    }
    const source: Record<string, unknown> =
      value instanceof Error
        ? { name: value.name, message: value.message, stack: value.stack, ...(value as unknown as Record<string, unknown>) }
        : (value as Record<string, unknown>);
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(source)) {
      const here = path === "" ? key.toLowerCase() : `${path}.${key.toLowerCase()}`;
      out[key] = set.fields.has(key.toLowerCase()) || set.paths.has(here) ? set.marker : walk(source[key], here, seen, set, depth + 1);
    }
    return out;
  } finally {
    seen.delete(value);
  }
}

/**
 * A copy of `value` with the listed fields, paths and patterns replaced by the marker. Strings are checked against every pattern, at
 * any depth and in arrays; numbers, booleans and null pass through; an unlisted field and text that matches no pattern are unchanged.
 * An error value is read as {name, message, stack} plus its own fields. A cycle is cut at the marker. Never throws: on an internal
 * error it returns the marker alone.
 */
export function redact<T = unknown>(value: T): T | string {
  try {
    return walk(value, "", new WeakSet<object>(), compile(), 0) as T;
  } catch {
    return list.marker;
  }
}

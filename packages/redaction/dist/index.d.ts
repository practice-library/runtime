/**
 * The longest string the redactor runs a pattern on. A longer string is returned as the marker alone, so no pattern is ever run on
 * an input long enough to make a pattern slow (the email pattern is quadratic on a long string with no "@"). The ceiling the bound
 * must stay under is a ceiling that a test may supply.
 */
export declare const MAX_STRING_LENGTH = 10000;
/**
 * The deepest container the redactor walks: the value passed to `redact` is at depth 0 and each object key and each array item is one
 * deeper. A container below this depth is replaced by the marker, so a deeply nested input cannot exhaust the stack.
 */
export declare const MAX_DEPTH = 32;
/**
 * The most items of one array the redactor keeps. The items past it are dropped and the marker is appended as the last element, so an
 * array of any length gives a result of at most this length plus one.
 */
export declare const MAX_ARRAY_LENGTH = 1000;
/**
 * A copy of `value` with the listed fields, paths and patterns replaced by the marker. Strings are checked against every pattern, at
 * any depth and in arrays; numbers, booleans and null pass through; an unlisted field and text that matches no pattern are unchanged.
 * An error value is read as {name, message, stack} plus its own fields. A cycle is cut at the marker. Never throws: on an internal
 * error it returns the marker alone.
 */
export declare function redact<T = unknown>(value: T): T | string;

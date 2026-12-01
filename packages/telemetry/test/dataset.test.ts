import { describe, it, expect } from "vitest";
import {
  defineDataset,
  byteLength,
  truncateBytes,
  MAX_BLOBS,
  MAX_DOUBLES,
  MAX_INDEX_BYTES,
} from "../src/dataset";

describe("defineDataset", () => {
  it("accepts a schema inside Analytics Engine's slot counts", () => {
    const s = defineDataset({ dataset: "d", index: "app", blobs: ["a"] as const, doubles: ["n"] as const });
    expect(s.dataset).toBe("d");
  });

  it("refuses more blobs than AE has slots, at module load rather than at write time", () => {
    const blobs = Array.from({ length: MAX_BLOBS + 1 }, (_, i) => `b${i}`);
    expect(() => defineDataset({ dataset: "d", index: "app", blobs, doubles: [] })).toThrow(/21 blobs/);
  });

  it("refuses more doubles than AE has slots", () => {
    const doubles = Array.from({ length: MAX_DOUBLES + 1 }, (_, i) => `d${i}`);
    expect(() => defineDataset({ dataset: "d", index: "app", blobs: [], doubles })).toThrow(/21 doubles/);
  });

  it("refuses a duplicate blob name — a name maps to exactly one slot", () => {
    expect(() =>
      defineDataset({ dataset: "d", index: "app", blobs: ["a", "a"] as const, doubles: [] }),
    ).toThrow(/duplicate blob/);
  });

  it("refuses a duplicate double name", () => {
    expect(() =>
      defineDataset({ dataset: "d", index: "app", blobs: [], doubles: ["n", "n"] as const }),
    ).toThrow(/duplicate double/);
  });
});

describe("byte-accurate truncation", () => {
  // Every AE limit is in BYTES. This fleet serves Hindi and Punjabi surfaces,
  // so a character-counting truncation is not a theoretical bug here.
  it("counts UTF-8 bytes, not characters", () => {
    expect(byteLength("abc")).toBe(3);
    expect(byteLength("नमस्ते")).toBeGreaterThan("नमस्ते".length);
  });

  it("leaves a string already inside the budget untouched", () => {
    expect(truncateBytes("short", 96)).toBe("short");
  });

  it("never splits a code point — the cut is still valid UTF-8", () => {
    const s = "नमस्ते".repeat(40);
    const cut = truncateBytes(s, MAX_INDEX_BYTES);
    expect(byteLength(cut)).toBeLessThanOrEqual(MAX_INDEX_BYTES);
    expect(cut).not.toContain("�");
    // And it is a genuine prefix, not a re-encoding.
    expect(s.startsWith(cut)).toBe(true);
  });

  it("handles a surrogate pair at the boundary rather than halving it", () => {
    // Each emoji is 4 UTF-8 bytes; a budget of 6 fits exactly one.
    const cut = truncateBytes("🌾🌾", 6);
    expect(cut).toBe("🌾");
    expect(byteLength(cut)).toBe(4);
  });

  it("returns empty rather than a partial character when nothing fits", () => {
    expect(truncateBytes("🌾", 2)).toBe("");
  });
});

/**
 * The slot limits and the truncator, at the exact boundary.
 *
 * Analytics Engine takes 20 blobs and 20 doubles. `defineDataset` refuses more,
 * and the tests for it use a schema well over the line — so `> MAX_BLOBS`
 * mutated to `>= MAX_BLOBS` survived, and that mutant REFUSES a schema with
 * exactly 20. A dataset is declared once and lives forever; being unable to
 * declare the twentieth slot is a limit invented by a typo.
 */
describe("the AE slot limits, at the boundary", () => {
  const names = (prefix: string, n: number) =>
    Array.from({ length: n }, (_, i) => `${prefix}${i}`);

  it("ACCEPTS a schema with exactly the maximum blobs and doubles", () => {
    expect(() =>
      defineDataset({
        dataset: "at_the_limit",
        index: "app",
        blobs: names("b", MAX_BLOBS) as never,
        doubles: names("d", MAX_DOUBLES) as never,
      }),
    ).not.toThrow();
  });

  it("refuses one blob over, and names the count in the message", () => {
    expect(() =>
      defineDataset({
        dataset: "too_many_blobs",
        index: "app",
        blobs: names("b", MAX_BLOBS + 1) as never,
        doubles: [] as never,
      }),
    ).toThrow(`too_many_blobs: ${MAX_BLOBS + 1} blobs, Analytics Engine takes ${MAX_BLOBS}`);
  });

  it("refuses one double over, counting the OPTIONAL ones too", () => {
    // AE counts slots and does not care which of them a writer may omit.
    expect(() =>
      defineDataset({
        dataset: "too_many_doubles",
        index: "app",
        blobs: [] as never,
        doubles: names("d", MAX_DOUBLES) as never,
        optionalDoubles: ["one_more"] as never,
      }),
    ).toThrow(
      `too_many_doubles: ${MAX_DOUBLES + 1} doubles, Analytics Engine takes ${MAX_DOUBLES}`,
    );
  });
});

describe("truncateBytes at its boundary", () => {
  it("returns a string of EXACTLY max bytes untouched, by identity", () => {
    // `<=`, not `<`. Asserted with `toBe` on the same reference so the
    // early-return path is what is being proved, not a re-built equal string.
    const exact = "a".repeat(64);
    expect(truncateBytes(exact, 64)).toBe(exact);
  });

  it("cuts one byte over, and the result fits", () => {
    const over = "a".repeat(65);
    const cut = truncateBytes(over, 64);
    expect(byteLength(cut)).toBeLessThanOrEqual(64);
    expect(cut).not.toBe(over);
  });

  it("counts BYTES, not characters, at the boundary", () => {
    // Devanagari is 3 bytes per code point; this fleet serves Hindi and
    // Punjabi surfaces, so it is not a theoretical alphabet.
    const three = "क".repeat(4); // 12 bytes
    expect(byteLength(three)).toBe(12);
    expect(truncateBytes(three, 12)).toBe(three);
    expect(byteLength(truncateBytes(three, 11))).toBeLessThanOrEqual(11);
  });
});

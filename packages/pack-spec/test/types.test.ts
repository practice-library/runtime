import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { sortKeys } from "../src/index";

const root = fileURLToPath(new URL("..", import.meta.url));
const types = (...args: string[]) => spawnSync("node", ["scripts/types.mjs", ...args], { cwd: root, encoding: "utf8" });

describe("scripts/types.mjs", () => {
  it("finds the committed types current, one .d.ts per schema", () => {
    expect(types("--check").status).toBe(0);
    expect(readdirSync(`${root}/generated`)).toEqual(["registration.d.ts", "wording.d.ts"]);
  });

  it("answers an unknown argument with exit 2", () => {
    expect(types("--write").status).toBe(2);
  });
});

describe("sortKeys", () => {
  it("sorts the keys of objects at every depth and keeps array order", () => {
    expect(JSON.stringify(sortKeys({ b: [{ z: 1, a: 2 }, 3], a: null }))).toBe('{"a":null,"b":[{"a":2,"z":1},3]}');
  });

  it("sorts integer-like keys in byte order, not numeric order, at every depth", () => {
    expect(JSON.stringify(sortKeys({ b: 1, "10": 2, "2": 3 }))).toBe('{"10":2,"2":3,"b":1}');
    expect(JSON.stringify(sortKeys({ x: [{ "9": 1, "100": 2, a: 3 }] }))).toBe('{"x":[{"100":2,"9":1,"a":3}]}');
    expect(Object.keys(sortKeys({ b: 1, "10": 2, "2": 3 }) as object)).toEqual(["10", "2", "b"]);
  });
});

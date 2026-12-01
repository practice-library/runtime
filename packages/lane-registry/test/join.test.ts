import { describe, expect, it } from "vitest";
import { composeLaneConfig, parseJoin } from "../src/index";
import { agri, code, health, settings } from "./fixtures";

const join = { vertical: "agri", labelKey: "label_arhatiya", nameAskKey: "ask_name", order: 2 };

describe("lane registry join", () => {
  it("accepts a join of exactly vertical, labelKey, nameAskKey and order", () => {
    expect(parseJoin(join, "agri")).toEqual(join);
    expect(parseJoin(undefined, "agri")).toBeUndefined();
  });

  it("refuses a join with a fifth key: lane_registry.row_invalid", () => {
    expect(code(() => parseJoin({ ...join, extra: 1 }, "agri"))).toBe("lane_registry.row_invalid");
  });

  it("refuses a join whose vertical differs from the vertical of its registration: lane_registry.row_invalid", () => {
    expect(code(() => parseJoin({ ...join, vertical: "health" }, "agri"))).toBe("lane_registry.row_invalid");
    expect(code(() => composeLaneConfig([{ ...agri, join: { ...join, vertical: "health" } }], settings))).toBe("lane_registry.row_invalid");
  });

  it("refuses a join without vertical: lane_registry.row_invalid", () => {
    const { vertical: _v, ...rest } = join;
    expect(code(() => parseJoin(rest, "agri"))).toBe("lane_registry.row_invalid");
  });

  it("refuses a join order given twice: lane_registry.duplicate", () => {
    const twin = { ...health, join: { ...health.join, order: 2 } };
    expect(code(() => composeLaneConfig([agri, twin], settings))).toBe("lane_registry.duplicate");
  });

  it("refuses a join with a missing or malformed value: lane_registry.row_invalid", () => {
    for (const bad of [{ ...join, order: 0 }, { ...join, order: 1.5 }, { ...join, order: "2" }, { ...join, labelKey: "" },
      { ...join, nameAskKey: 3 }, "join", [join], null]) {
      expect(code(() => parseJoin(bad, "agri"))).toBe("lane_registry.row_invalid");
    }
    const { nameAskKey: _n, ...rest } = join;
    expect(code(() => parseJoin(rest, "agri"))).toBe("lane_registry.row_invalid");
  });
});

import { describe, expect, it } from "vitest";
import { composeLaneConfig, rowForOrder, rowGrants, sensitivitiesOf } from "../src/index";
import { agri, code, health, salon, settings } from "./fixtures";

describe("composeLaneConfig", () => {
  it("composes the registrations and the settings, rows ordered by packId", () => {
    const c = composeLaneConfig([agri, salon, health], settings);
    expect(c.lanes.map((r) => r.packId)).toEqual(["nic2025:461001", "nic2025:862003", "nic2025:962100"]);
    expect(c.otherVerticals).toEqual(["msme_factory"]);
    expect(c.sensitivities).toEqual(settings.sensitivities);
    expect(c.lanes[2]).not.toHaveProperty("join");
  });

  it("refuses a repeated lane, vertical, join choice, pack id or alias word: lane_registry.duplicate", () => {
    const other = { ...salon };
    for (const patch of [{ lane: "agri" }, { vertical: "agri" }, { joinChoice: "arhatiya" }, { packId: "nic2025:461001" },
      { flowAliases: { other: ["AADHAT"] } }]) {
      expect(code(() => composeLaneConfig([agri, { ...other, ...patch }], settings))).toBe("lane_registry.duplicate");
    }
    expect(code(() => composeLaneConfig([agri, { ...salon, flowAliases: { commission: ["aadhat"] } }], settings))).toBeUndefined();
  });

  it("refuses a registration that is not one object, or lacks or adds a field, or has a wrong type: lane_registry.row_invalid", () => {
    const { helpKey: _h, ...lacking } = salon;
    for (const bad of [[], "x", null, lacking, { ...salon, extra: 1 }, { ...salon, verbs: "hours" }, { ...salon, lane: "Bad Lane" },
      { ...salon, packId: "x" }, { ...salon, sensitivity: "secret" }, { ...salon, flowAliases: [] }, { ...salon, flowAliases: { a: 1 } },
      { ...salon, join: null }]) {
      expect(code(() => composeLaneConfig([bad], settings))).toBe("lane_registry.row_invalid");
    }
    expect(code(() => composeLaneConfig({}, settings))).toBe("lane_registry.row_invalid");
    expect(code(() => composeLaneConfig([salon], { sensitivities: ["none"] }))).toBe("lane_registry.row_invalid");
  });

  it("refuses otherVerticals that repeat, are not names, or name a registered vertical, and a __proto__ alias flow", () => {
    expect(code(() => composeLaneConfig([salon], { ...settings, otherVerticals: ["a", "a"] }))).toBe("lane_registry.row_invalid");
    expect(code(() => composeLaneConfig([salon], { ...settings, otherVerticals: [""] }))).toBe("lane_registry.row_invalid");
    expect(code(() => composeLaneConfig([salon], { ...settings, otherVerticals: ["salon"] }))).toBe("lane_registry.duplicate");
    const proto = JSON.parse('{"__proto__": ["aadhat"]}');
    expect(code(() => composeLaneConfig([{ ...salon, flowAliases: proto }], settings))).toBe("lane_registry.row_invalid");
  });

  it("refuses a reserved lane: lane_registry.reserved_lane", () => {
    expect(code(() => composeLaneConfig([{ ...salon, lane: "founder" }], settings))).toBe("lane_registry.reserved_lane");
    expect(code(() => composeLaneConfig([{ ...salon, lane: "unjoined" }], settings))).toBe("lane_registry.reserved_lane");
  });
});

describe("sensitivitiesOf", () => {
  it("reads the settings' sensitivities and refuses an empty, repeated or missing list", () => {
    expect(sensitivitiesOf(settings)).toEqual(settings.sensitivities);
    for (const bad of [null, [], {}, { sensitivities: [] }, { sensitivities: ["a", "a"] }, { sensitivities: [""] }, { sensitivities: [1] }]) {
      expect(code(() => sensitivitiesOf(bad))).toBe("lane_registry.row_invalid");
    }
  });
});

describe("rowForOrder and rowGrants", () => {
  const c = composeLaneConfig([agri, health, salon], settings);
  it("answers the row offered at a menu number and none for a number nobody has or a row without join", () => {
    expect(rowForOrder(c, 1)?.lane).toBe("health");
    expect(rowForOrder(c, 2)?.lane).toBe("agri");
    expect(rowForOrder(c, 3)).toBeUndefined();
  });

  it("answers whether the registered row of a vertical grants a key", () => {
    expect(rowGrants(c, "agri", "agriculture")).toBe(true);
    expect(rowGrants(c, "agri", "book")).toBe(false);
    expect(rowGrants(c, "unknown", "book")).toBe(false);
    expect(rowGrants(c, undefined, "book")).toBe(false);
  });
});

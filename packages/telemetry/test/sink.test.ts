import { describe, it, expect } from "vitest";
import { sink, toDataPoint } from "../src/sink";
import { defineDataset, MAX_BLOB_BYTES, MAX_INDEX_BYTES, MAX_POINTS_PER_INVOCATION } from "../src/dataset";
import { REQUESTS } from "../src/schemas";
import { MAX_DETAIL_BYTES, requestEvent } from "../src/events";
import { selectList } from "../src/sql";

const SCHEMA = defineDataset({
  dataset: "test_ds",
  index: "app",
  blobs: ["app", "route", "detail"] as const,
  doubles: ["status", "duration_ms"] as const,
});

type Point = { indexes?: string[]; blobs?: (string | null)[]; doubles?: number[] };

function fake() {
  const points: Point[] = [];
  return { points, writeDataPoint: (p: Point) => void points.push(p) };
}

describe("toDataPoint — the slot mapping IS the contract", () => {
  it("puts named fields in declared order", () => {
    const { point } = toDataPoint(SCHEMA, {
      index: "shell",
      app: "shell",
      route: "/login",
      detail: "",
      status: 200,
      duration_ms: 12,
    } as never);
    expect(point.indexes).toEqual(["shell"]);
    expect(point.blobs).toEqual(["shell", "/login", ""]);
    expect(point.doubles).toEqual([200, 12]);
  });

  it("distinguishes an absent blob (null) from an empty one ('')", () => {
    // AE stores both and the SQL API can tell them apart. '' says the request
    // had no route; null says this writer never reported one — which is the
    // difference between a fact and missing instrumentation.
    const { point } = toDataPoint(SCHEMA, {
      index: "shell",
      app: "shell",
      route: "",
      detail: null,
      status: 200,
      duration_ms: 0,
    } as never);
    expect(point.blobs?.[1]).toBe("");
    expect(point.blobs?.[2]).toBeNull();
  });

  it("substitutes 0 for a non-finite double rather than losing the whole point", () => {
    const { point } = toDataPoint(SCHEMA, {
      index: "shell",
      app: "shell",
      route: "/",
      detail: "",
      status: Number.NaN,
      duration_ms: Number.POSITIVE_INFINITY,
    } as never);
    expect(point.doubles).toEqual([0, 0]);
  });

  it("truncates an oversized index and reports that it did", () => {
    const long = "x".repeat(MAX_INDEX_BYTES + 50);
    const { point, truncated } = toDataPoint(SCHEMA, {
      index: long,
      app: "shell",
      route: "/",
      detail: "",
      status: 200,
      duration_ms: 1,
    } as never);
    expect(point.indexes?.[0]).toHaveLength(MAX_INDEX_BYTES);
    expect(truncated).toContain("index");
  });

  it("spends the 16 KB blob budget left to right, so identity survives a huge detail", () => {
    // The reason `schemas.ts` puts `detail` last: the SUM is capped, so the
    // free-form field is the one that gets cut, never the route.
    const { point, truncated } = toDataPoint(SCHEMA, {
      index: "shell",
      app: "shell",
      route: "/api/handoff",
      detail: "y".repeat(MAX_BLOB_BYTES * 2),
      status: 500,
      duration_ms: 3,
    } as never);
    expect(point.blobs?.[0]).toBe("shell");
    expect(point.blobs?.[1]).toBe("/api/handoff");
    expect(truncated).toEqual(["detail"]);
    const total = (point.blobs ?? []).reduce((n, b) => n + (b ? new TextEncoder().encode(b).length : 0), 0);
    expect(total).toBeLessThanOrEqual(MAX_BLOB_BYTES);
  });
});

describe("sink", () => {
  it("writes through to the binding", () => {
    const ds = fake();
    const s = sink(SCHEMA, ds);
    const out = s.write({ index: "shell", app: "shell", route: "/", detail: "", status: 200, duration_ms: 1 } as never);
    expect(out).toEqual({ written: true, truncated: [] });
    expect(ds.points).toHaveLength(1);
    expect(s.count()).toBe(1);
  });

  it("is a silent no-op with no binding, because telemetry must never become the outage", () => {
    for (const absent of [null, undefined]) {
      const s = sink(SCHEMA, absent);
      expect(s.write({ index: "a", app: "a", route: "/", detail: "", status: 200, duration_ms: 0 } as never)).toEqual({
        written: false,
        reason: "unbound",
      });
      expect(s.count()).toBe(0);
    }
  });

  it("stops at 250 points per invocation and SAYS SO, instead of being dropped in silence", () => {
    const ds = fake();
    const s = sink(SCHEMA, ds);
    const event = { index: "a", app: "a", route: "/", detail: "", status: 200, duration_ms: 0 } as never;
    for (let i = 0; i < MAX_POINTS_PER_INVOCATION; i++) expect(s.write(event).written).toBe(true);
    const over = s.write(event);
    expect(over).toMatchObject({ written: false, reason: "budget" });
    expect(ds.points).toHaveLength(MAX_POINTS_PER_INVOCATION);
  });

  it("swallows a throwing binding and reports it", () => {
    const s = sink(SCHEMA, {
      writeDataPoint() {
        throw new Error("pipeline gone");
      },
    });
    expect(s.write({ index: "a", app: "a", route: "/", detail: "", status: 200, duration_ms: 0 } as never)).toEqual({
      written: false,
      reason: "threw",
      detail: "pipeline gone",
    });
  });
});

describe("the shipped schemas", () => {
  it("REQUESTS puts identity FIRST, which is what the budget order protects", () => {
    // Not decoration: `toDataPoint` spends the blob budget in this order, so
    // reordering these would make a large detail cost the route.
    expect(REQUESTS.blobs[0]).toBe("app");
    expect(REQUESTS.blobs.indexOf("route")).toBeLessThan(REQUESTS.blobs.indexOf("detail"));
  });

  it("no longer requires `detail` to be LAST, because slots are appended behind it", () => {
    // THIS ASSERTION WAS INVERTED ON PURPOSE, and the reason is the whole
    // trade. It used to demand `detail` be the final blob — correct while
    // nothing followed it. Slot order in AE is PERMANENT, so the three
    // acquisition fields could only be appended, which necessarily put short
    // fields behind the one unbounded field on a left-to-right budget.
    //
    // The invariant that replaces it is stronger, not weaker: `detail` is
    // CAPPED, so the tail cannot be starved arithmetically rather than merely
    // in practice. Deleting this pair and restoring "detail last" would mean
    // silently rewriting every row already stored.
    expect(REQUESTS.blobs.indexOf("detail")).toBeLessThan(REQUESTS.blobs.length - 1);
    const tail = REQUESTS.blobs.slice(REQUESTS.blobs.indexOf("detail") + 1);
    expect([...tail]).toEqual(["referrer_host", "country", "client_kind"]);
  });

  it("caps `detail` far below the budget, so everything behind it always fits", () => {
    const point = toDataPoint(REQUESTS, requestEvent("shell", {
      route: "/", method: "GET", status: 200, startedAt: 0, now: () => 1,
      detail: "x".repeat(5000),
      referrerHost: "wa.me", country: "IN", clientKind: "human",
    }));
    // The three appended fields survive a detail that would once have eaten
    // most of the budget — which is the property the cap exists for.
    expect(point.point.blobs.slice(-3)).toEqual(["wa.me", "IN", "human"]);
    expect((point.point.blobs[4] ?? "").length).toBeLessThanOrEqual(MAX_DETAIL_BYTES);
  });

  it("indexes by app, which is low-cardinality — AE samples by index1", () => {
    expect(REQUESTS.index).toBe("app");
  });
});

describe("optional doubles, the append-safe slot", () => {
  const OPTIONAL_SCHEMA = defineDataset({
    dataset: "t",
    index: "app",
    blobs: ["app"] as const,
    doubles: ["a"] as const,
    optionalDoubles: ["b", "c"] as const,
  });

  it("writes an omitted optional double as 0, not as a dropped point", () => {
    const { point } = toDataPoint(OPTIONAL_SCHEMA, { index: "x", app: "x", a: 1 });
    // The whole reason this exists: a writer that predates the append still
    // produces a valid point rather than failing to compile.
    expect(point.doubles).toEqual([1, 0, 0]);
  });

  it("puts optional doubles AFTER the required ones, always", () => {
    const { point } = toDataPoint(OPTIONAL_SCHEMA, { index: "x", app: "x", a: 1, b: 2, c: 3 });
    // Slot order IS the contract. If an optional slot could land before a
    // required one, appending would silently rewrite existing rows' meaning —
    // the exact failure this package was built to prevent.
    expect(point.doubles).toEqual([1, 2, 3]);
  });

  it("generates read-back SQL covering the appended slots", () => {
    expect(selectList(OPTIONAL_SCHEMA)).toBe("index1 as app, blob1 as app, double1 as a, double2 as b, double3 as c");
  });

  it("counts optional doubles against the AE slot limit", () => {
    // AE counts slots and does not care which a writer may omit.
    expect(() =>
      defineDataset({
        dataset: "too-wide",
        index: "app",
        blobs: [] as const,
        doubles: Array.from({ length: 19 }, (_, i) => `d${i}`) as unknown as readonly string[] as never,
        optionalDoubles: ["x", "y"] as const,
      }),
    ).toThrow(/Analytics Engine takes/);
  });

  it("REFUSES a name that appears in both lists", () => {
    // Two slots for one name would make the read-back ambiguous.
    expect(() =>
      defineDataset({
        dataset: "dupe",
        index: "app",
        blobs: [] as const,
        doubles: ["a"] as const,
        optionalDoubles: ["a"] as const,
      }),
    ).toThrow(/duplicate double name/);
  });
});

/**
 * The budget arithmetic at its edges.
 *
 * The tests above prove the budget is spent left to right and that identity
 * survives a huge detail, which is the property the ordering rule exists for.
 * What they do not reach is the arithmetic itself: mutation testing showed that
 * `budget -= byteLength(cut)` could become `+=`, `blobs.push(cut)` could be
 * deleted outright, and `<=` could become `<`, all with the suite green.
 *
 * These matter because Analytics Engine silently drops a data point that breaks
 * its limits — there is no error to catch. A slot that goes missing from the
 * blobs array shifts every later field by one, which is the same
 * reads-the-wrong-column failure `sql.ts` exists to prevent, arriving from the
 * write side instead.
 */
describe("the 16 KB blob budget, at its edges", () => {
  const point = (event: Record<string, unknown>) =>
    toDataPoint(SCHEMA, event as never);

  it("keeps a blob that EXACTLY fills the budget, rather than truncating it", () => {
    // `<=`, not `<`. One byte of difference between "fits" and "cut in half".
    const exact = "a".repeat(MAX_BLOB_BYTES);
    const { point: p, truncated } = point({ app: exact });
    expect(p.blobs[0]).toBe(exact);
    expect(truncated).toEqual([]);
  });

  it("truncates a blob one byte over the budget, and says which one", () => {
    const over = "a".repeat(MAX_BLOB_BYTES + 1);
    const { point: p, truncated } = point({ app: over });
    expect(p.blobs[0]!.length).toBe(MAX_BLOB_BYTES);
    expect(truncated).toEqual(["app"]);
  });

  it("STILL EMITS a slot for a truncated blob, so later fields do not shift", () => {
    // `blobs.push(cut)` deleted leaves a shorter array, and every field behind
    // it moves up one slot — `route` would be read as `app` forever after.
    const { point: p } = point({
      app: "a".repeat(MAX_BLOB_BYTES + 10),
      route: "/orders",
      detail: "d",
    });
    expect(p.blobs).toHaveLength(SCHEMA.blobs.length);
    expect(p.blobs[1]).toBe("");
    expect(p.blobs[2]).toBe("");
  });

  it("SPENDS the budget on a truncated blob rather than refunding it", () => {
    // `budget -= byteLength(cut)` mutated to `+=` doubles the allowance for
    // everything behind the first oversized field, and the data point then
    // exceeds AE's ceiling and is dropped whole — silently, with no error.
    const { point: p } = point({
      app: "a".repeat(MAX_BLOB_BYTES),
      route: "b".repeat(100),
      detail: "c".repeat(100),
    });
    const total = p.blobs.reduce((n, b) => n + (b ?? "").length, 0);
    expect(total).toBeLessThanOrEqual(MAX_BLOB_BYTES);
    expect(p.blobs[1]).toBe("");
    expect(p.blobs[2]).toBe("");
  });

  it("treats an ABSENT and a NULL blob the same, and neither as the string 'null'", () => {
    // Both arms of `v === undefined || v === null`. Without them these become
    // the literal text "undefined" and "null" in a dashboard column, which is
    // exactly where somebody is deciding whether instrumentation is missing.
    expect(point({ app: "x" }).point.blobs).toEqual(["x", null, null]);
    expect(point({ app: "x", route: null, detail: undefined }).point.blobs).toEqual([
      "x",
      null,
      null,
    ]);
  });

  it("writes an empty index when the event names none at all", () => {
    // `String(e.index ?? "")`. Never exercised: every other test supplies the
    // index field. AE requires an index, so the fallback is what stops the
    // whole point being rejected.
    expect(point({}).point.indexes).toEqual([""]);
  });
});

describe("the per-invocation point cap explains itself", () => {
  it("names the limit in the detail, not just in the reason code", () => {
    // The `reason` is for code and the `detail` is for the person reading the
    // log. An empty detail leaves them with "budget" and no number.
    const s = sink(SCHEMA, fake());
    for (let i = 0; i < MAX_POINTS_PER_INVOCATION; i += 1) {
      s.write({ app: "a", route: "/", detail: "", status: 200, duration_ms: 1 } as never);
    }
    const refused = s.write({
      app: "a",
      route: "/",
      detail: "",
      status: 200,
      duration_ms: 1,
    } as never);
    expect(refused).toEqual({
      written: false,
      reason: "budget",
      detail: `${MAX_POINTS_PER_INVOCATION} data points already written this invocation`,
    });
  });
});

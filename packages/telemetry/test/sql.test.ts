import { describe, it, expect } from "vitest";
import {
  selectList,
  rawQuery,
  requestSummarySql,
  jobSummarySql,
  acquisitionSummarySql,
  blobSlot,
} from "../src/sql";
import { REQUESTS, JOBS, DATASETS } from "../src/schemas";

describe("generated SQL", () => {
  it("names every slot from the schema, in order", () => {
    expect(selectList(REQUESTS)).toBe(
      "index1 as app, blob1 as app, blob2 as route, blob3 as method, blob4 as outcome, blob5 as detail, " +
        // Three acquisition dimensions were appended BEHIND `detail`, which
        // is the only placement AE's permanent slot order allows.
        "blob6 as referrer_host, blob7 as country, blob8 as client_kind, " +
        // Three phase timings were appended. This expectation is the POINT of
        // the generator: read-back SQL comes from the same declaration as the
        // writer, so a slot cannot exist in one and not the other.
        "double1 as status, double2 as duration_ms, double3 as verify_ms, double4 as jwks_ms, " +
        "double5 as memberships_ms",
    );
  });

  it("bounds a raw query by time, so it does not scan three months to answer about today", () => {
    const q = rawQuery(JOBS, 6);
    expect(q).toContain("from easyly_jobs");
    expect(q).toContain("interval '6' hour");
  });

  // The hand-written summaries have to agree with the generated slot order, and
  // nothing but a test can hold them to it — a wrong slot produces a query that
  // runs, returns rows, and answers a different question.
  it("the request summary reads the slots the schema declares", () => {
    const q = requestSummarySql();
    expect(q).toContain(`blob${REQUESTS.blobs.indexOf("app") + 1} as app`);
    expect(q).toContain(`blob${REQUESTS.blobs.indexOf("route") + 1} as route`);
    expect(q).toContain(`double${REQUESTS.doubles.indexOf("status") + 1} >= 500`);
    expect(q).toContain(`double${REQUESTS.doubles.indexOf("duration_ms") + 1}`);
  });

  it("the job summary reads the slots the schema declares", () => {
    const q = jobSummarySql();
    expect(q).toContain(`blob${JOBS.blobs.indexOf("job") + 1} as job`);
    expect(q).toContain(`avg(double${JOBS.doubles.indexOf("ok") + 1})`);
  });

  it("counts with sum(_sample_interval), never count(), because AE samples under load", () => {
    expect(requestSummarySql()).toContain("sum(_sample_interval)");
    expect(requestSummarySql()).not.toMatch(/\bcount\(\)/);
  });

  it("every dataset has a distinct name — two schemas on one dataset interleave slots", () => {
    const names = DATASETS.map((d) => d.dataset);
    expect(new Set(names).size).toBe(names.length);
  });
});

describe("the acquisition read-back, and the slot numbers it rests on", () => {
  it("asks the schema for its slots rather than counting them by hand", () => {
    // The failure this file's header names: a hand-counted slot produces SQL
    // that runs, returns rows, and answers a different question. Appending
    // three blobs is exactly when that gets miscounted.
    expect(blobSlot(REQUESTS, "referrer_host")).toBe("blob6");
    expect(blobSlot(REQUESTS, "country")).toBe("blob7");
    expect(blobSlot(REQUESTS, "client_kind")).toBe("blob8");
    expect(acquisitionSummarySql()).toContain("blob6 as referrer_host");
  });

  it("catches every OTHER hand-written slot in this module drifting from the schema", () => {
    // `requestSummarySql` still spells `blob1`/`blob2`/`double1` out. That is
    // fine while it is checked, and this is the check: it re-derives each one
    // and fails if the schema moved underneath it.
    const q = requestSummarySql();
    expect(q).toContain(`${blobSlot(REQUESTS, "app")} as app`);
    expect(q).toContain(`${blobSlot(REQUESTS, "route")} as route`);
    // `double1` is `status` and `double2` is `duration_ms`; the aggregate reads
    // both positionally.
    expect(REQUESTS.doubles[0]).toBe("status");
    expect(REQUESTS.doubles[1]).toBe("duration_ms");
  });

  it("GROUPS by client_kind instead of filtering humans out", () => {
    // The obvious query is `where client_kind = 'human'`, and it hides the
    // number that matters: a sitemap and an OG card were added, so crawler
    // traffic is EXPECTED to rise. Filtering it would make a change that worked
    // look like no change at all.
    const q = acquisitionSummarySql();
    expect(q).toContain("group by app, referrer_host, country, client_kind, route");
    // `route` is in the grouping so a consumer can subtract probes.
    // A user-agent classifier cannot see a scanner that spoofs a browser; the
    // path it asked for is the signal that can't be forged.
    expect(q).toContain(`${blobSlot(REQUESTS, "route")} as route`);
    expect(q).not.toMatch(/where[\s\S]*client_kind\s*=/);
  });

  it("bounds the scan and sums the sample interval, like every other aggregate here", () => {
    expect(acquisitionSummarySql(6)).toContain("interval '6' hour");
    expect(acquisitionSummarySql()).toContain("sum(_sample_interval)");
    expect(acquisitionSummarySql()).not.toMatch(/\bcount\(\)/);
  });

  it("throws rather than emitting a blobNaN for a slot that does not exist", () => {
    // AND THE TYPE DOES NOT CATCH THIS, which is why the throw is load-bearing
    // rather than defensive decoration. `B` is inferred from BOTH arguments, so
    // a bad name simply widens `B` and compiles clean. Without the throw,
    // `indexOf` returns -1 and the generated SQL says `blob0` — a query that
    // runs, returns rows, and answers a different question, which is precisely
    // the failure this module's header exists to prevent.
    expect(() => blobSlot(REQUESTS, "nope")).toThrow(/no blob named nope/);
  });
});

/**
 * The rest of the query, which nothing asserted.
 *
 * The tests above pin the SLOTS, and they pin them well: each one derives the
 * number from the schema, so an inserted slot fails them rather than silently
 * shifting a column. That risk is
 * covered.
 *
 * Nothing asserted anything ELSE about these queries. Mutation testing emptied
 * sixteen template-literal lines across the four generators and the suite
 * stayed green: `from easyly_requests`, the `where timestamp > now() - interval`
 * bound, the `group by`, the `order by`. Each of those is load-bearing and each
 * fails differently:
 *
 *   - no `from`   — the query does not run at all, which is the harmless one.
 *   - no `where`  — it runs, and scans three months. This file's own header
 *                   says why that matters: it "burns the read-query allowance
 *                   to answer a question about this morning", and the read
 *                   allowance is the metered half of Analytics Engine's free
 *                   tier.
 *   - no `group by` — it runs and returns rows, one per raw event instead of
 *                   one per route. `sum(_sample_interval)` then reads as a
 *                   per-event number that looks like a total.
 *   - no `order by` — it runs and returns the right rows in an order the
 *                   caller's `limit`/eyeball then truncates arbitrarily.
 *
 * Asserted as WHOLE STRINGS rather than more `toContain` fragments, because
 * fragments are what left the gap: every fragment the old tests named was
 * present, and everything they did not name could go. The slot numbers are
 * still interpolated from the schema, so these stay drift-proof — an appended
 * slot updates the expectation and a REORDERED one still fails.
 */
describe("the whole generated query, not just its slots", () => {
  const b = (name: string) => blobSlot(REQUESTS, name);
  const d = (name: string) => `double${REQUESTS.doubles.indexOf(name as never) + 1}`;

  it("requestSummarySql is bounded, grouped and ordered", () => {
    expect(requestSummarySql(6)).toBe(
      `select ${b("app")} as app, ${b("route")} as route,\n` +
        `       sum(_sample_interval) as requests,\n` +
        `       sum(if(${d("status")} >= 500, _sample_interval, 0)) as failures,\n` +
        `       quantileWeighted(0.95)(${d("duration_ms")}, _sample_interval) as p95_ms\n` +
        `from easyly_requests\n` +
        `where timestamp > now() - interval '6' hour\n` +
        `group by app, route\n` +
        `order by requests desc`,
    );
  });

  it("jobSummarySql is bounded, grouped and ordered", () => {
    expect(jobSummarySql(12)).toBe(
      `select blob${JOBS.blobs.indexOf("job") + 1} as job,\n` +
        `       sum(_sample_interval) as runs,\n` +
        `       avg(double${JOBS.doubles.indexOf("ok") + 1}) as ok_rate,\n` +
        `       max(timestamp) as last_run\n` +
        `from easyly_jobs\n` +
        `where timestamp > now() - interval '12' hour\n` +
        `group by job\n` +
        `order by last_run desc`,
    );
  });

  it("acquisitionSummarySql groups by every dimension it selects", () => {
    // `client_kind` is a GROUPING column rather than a filter, deliberately —
    // filtering bots out would make a change that worked look like no change.
    // A dropped `group by` is how that decision gets silently reversed.
    //
    // `route` was added for a different reason: `client_kind` is derived
    // from the user-agent, so it cannot see a scanner that spoofs a browser.
    // The path requested is the one signal an attacker does not control, and
    // without it in the grouping a consumer cannot subtract probes at all.
    expect(acquisitionSummarySql(1)).toBe(
      `select ${b("app")} as app, ${b("referrer_host")} as referrer_host,\n` +
        `       ${b("country")} as country, ${b("client_kind")} as client_kind,\n` +
        `       ${b("route")} as route,\n` +
        `       sum(_sample_interval) as requests\n` +
        `from easyly_requests\n` +
        `where timestamp > now() - interval '1' hour\n` +
        `group by app, referrer_host, country, client_kind, route\n` +
        `order by requests desc`,
    );
  });

  it("rawQuery selects the schema's own slot list, bounded and capped", () => {
    expect(rawQuery(JOBS, 3)).toBe(
      `select timestamp, ${selectList(JOBS)}, _sample_interval\n` +
        `from easyly_jobs\n` +
        `where timestamp > now() - interval '3' hour\n` +
        `order by timestamp desc\n` +
        `limit 100`,
    );
  });

  it("every generator defaults to 24 hours rather than to no bound at all", () => {
    // The default is the case a caller gets by writing nothing, so it is the
    // one most likely to be wrong and least likely to be noticed.
    for (const q of [
      requestSummarySql(),
      jobSummarySql(),
      acquisitionSummarySql(),
      rawQuery(REQUESTS),
    ]) {
      expect(q).toContain("where timestamp > now() - interval '24' hour");
    }
  });

  it("blobSlot refuses a name the schema does not declare", () => {
    // The throw exists so a typo cannot become `blobNaN` in generated SQL.
    expect(() => blobSlot(REQUESTS, "not_a_slot" as never)).toThrow(
      "no blob named not_a_slot in easyly_requests",
    );
  });
});

/**
 * Second pass: a slot list pinned against ITSELF proves nothing.
 *
 * `REQUESTS` has a literal `selectList` expectation above and `JOBS` did not,
 * so `JOBS.index` could be emptied with all 118 tests green. Verified by hand:
 * setting `index: ""` on `JOBS` failed nothing, while the same edit to
 * `REQUESTS.dataset` failed a test.
 *
 * THE WEAKNESS WAS IN THIS FILE'S OWN NEW TESTS, not only in the old ones. The
 * `rawQuery` assertion added above interpolates `selectList(JOBS)` into its own
 * expectation — the same function on both sides of the `toBe` — so it pins the
 * SQL around the slot list and is blind to the slot list itself. That is fine
 * as long as something else spells the list out, which for `JOBS` nothing did.
 *
 * Every dataset gets a literal expectation here, not a derived one. `DATASETS`
 * is the declared set, so a schema added without one fails the last test rather
 * than quietly joining unpinned.
 */
describe("every dataset's slot list, spelled out", () => {
  it("REQUESTS", () => {
    expect(REQUESTS.dataset).toBe("easyly_requests");
    expect(REQUESTS.index).toBe("app");
    expect(selectList(REQUESTS)).toBe(
      "index1 as app, blob1 as app, blob2 as route, blob3 as method, blob4 as outcome, " +
        "blob5 as detail, blob6 as referrer_host, blob7 as country, blob8 as client_kind, " +
        "double1 as status, double2 as duration_ms, double3 as verify_ms, double4 as jwks_ms, " +
        "double5 as memberships_ms",
    );
  });

  it("JOBS", () => {
    // `index: "app"` and not `"job"`: AE samples by index1, so it has to be the
    // low-cardinality one. A job name would give every cron its own sampling
    // bucket, which is the opposite of what index1 is for.
    expect(JOBS.dataset).toBe("easyly_jobs");
    expect(JOBS.index).toBe("app");
    expect(selectList(JOBS)).toBe(
      "index1 as app, blob1 as app, blob2 as job, blob3 as outcome, blob4 as detail, " +
        "double1 as ok, double2 as duration_ms, double3 as status",
    );
  });

  it("names every declared dataset above, so a new one cannot join unpinned", () => {
    // The guard on this describe block itself. Adding a schema to `DATASETS`
    // without a literal expectation fails here rather than silently inheriting
    // the derived-assertion weakness this block exists to close.
    expect(DATASETS.map((d) => d.dataset).sort()).toEqual(["easyly_jobs", "easyly_requests"]);
  });
});

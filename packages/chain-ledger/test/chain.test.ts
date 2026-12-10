import { describe, expect, it } from "vitest";
import crypto from "node:crypto";
import {
  GENESIS_HASH,
  appendChainEntry,
  chainHash,
  verifyChain,
  APPEND_RETRIES,
  ChainContentionError,
  type ChainRow,
} from "../src/index.js";

/** The exact expression existing chains were hashed with, kept here as a
 *  literal so the package is pinned against stored data rather than against
 *  itself. If these ever disagree, the stored chains are the ones that win. */
function forkHash(prevHash: string, fields: Record<string, unknown>): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ prevHash, ...fields }))
    .digest("hex");
}

const ADVANCE = {
  tenantId: "t1",
  contactId: "c1",
  entryKind: "advance",
  amount: 5000,
  note: null,
  createdAt: "2026-08-04T12:11:27.805Z",
};

describe("chainHash", () => {
  // THE POINT OF THE PACKAGE: it must reproduce what is
  // already stored, or adopting it silently invalidates live chains.
  it("reproduces the reference digest exactly", () => {
    expect(chainHash(GENESIS_HASH, ADVANCE)).toBe(forkHash(GENESIS_HASH, ADVANCE));
  });

  it("binds to the previous hash, so a rewrite upstream changes it", () => {
    expect(chainHash(GENESIS_HASH, ADVANCE)).not.toBe(chainHash("a".repeat(64), ADVANCE));
  });

  // Key order is part of the digest because JSON.stringify serializes in
  // insertion order. Stating it as a test so nobody "tidies" a field object.
  it("is sensitive to field order", () => {
    const a = chainHash(GENESIS_HASH, { x: 1, y: 2 });
    const b = chainHash(GENESIS_HASH, { y: 2, x: 1 });
    expect(a).not.toBe(b);
  });

  it("puts prevHash first, where the reference puts it", () => {
    expect(chainHash("p", { a: 1 })).toBe(
      crypto.createHash("sha256").update(JSON.stringify({ prevHash: "p", a: 1 })).digest("hex"),
    );
  });

  it("genesis is sixty-four zeros", () => {
    expect(GENESIS_HASH).toBe("0000000000000000000000000000000000000000000000000000000000000000");
  });
});

interface Row extends ChainRow {
  amount: number;
}

/** In-memory stand-in for the PostgREST builder chain the real client exposes. */
function fakeDb(
  rows: Row[] | null,
  opts: { failOn?: "select" | "insert" } = {},
) {
  const inserted: Record<string, unknown>[] = [];
  const api = {
    inserted,
    from() {
      let mode: "read" | "write" = "read";
      let payload: Record<string, unknown> | null = null;
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        insert: (row: Record<string, unknown>) => {
          mode = "write";
          payload = row;
          return builder;
        },
        maybeSingle: async () => {
          if (opts.failOn === "select") return { data: null, error: new Error("read failed") };
          const last = [...(rows ?? [])].sort((a, b) =>
            a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
          )[0];
          return { data: last ? { this_hash: last.this_hash } : null, error: null };
        },
        single: async () => {
          if (opts.failOn === "insert") return { data: null, error: new Error("write failed") };
          inserted.push(payload as Record<string, unknown>);
          return { data: { id: "new", ...payload }, error: null };
        },
        then: undefined as unknown,
      };
      // verifyChain awaits the builder itself after ordering.
      builder.then = (resolve: (v: unknown) => void) => {
        if (opts.failOn === "select") return resolve({ data: null, error: new Error("read failed") });
        return resolve({ data: rows, error: null });
      };
      void mode;
      return builder;
    },
  };
  return api;
}

const fields = (r: { amount: number; created_at: string }) => ({
  amount: r.amount,
  createdAt: r.created_at,
});

describe("appendChainEntry", () => {
  it("chains the first entry to genesis", async () => {
    const db = fakeDb([]);
    await appendChainEntry({
      db,
      table: "t",
      scopeColumn: "scope_id", tenantId: "t1",
      columns: { scope_id: "t1", amount: 10 },
      fields: (createdAt) => ({ amount: 10, createdAt }),
      now: () => "2026-01-01T00:00:00.000Z",
    });
    const row = db.inserted[0] as Record<string, string>;
    expect(row.prev_hash).toBe(GENESIS_HASH);
    expect(row.this_hash).toBe(
      chainHash(GENESIS_HASH, { amount: 10, createdAt: "2026-01-01T00:00:00.000Z" }),
    );
  });

  it("chains a later entry to the current head, not to genesis", async () => {
    const head = chainHash(GENESIS_HASH, { amount: 1, createdAt: "2026-01-01T00:00:00.000Z" });
    const db = fakeDb([
      { id: "1", scope_id: "t1", amount: 1, prev_hash: GENESIS_HASH, this_hash: head, created_at: "2026-01-01T00:00:00.000Z" },
    ]);
    await appendChainEntry({
      db,
      table: "t",
      scopeColumn: "scope_id", tenantId: "t1",
      columns: { scope_id: "t1", amount: 2 },
      fields: (createdAt) => ({ amount: 2, createdAt }),
      now: () => "2026-01-02T00:00:00.000Z",
    });
    expect((db.inserted[0] as Record<string, string>).prev_hash).toBe(head);
  });

  it("surfaces a failed head read rather than chaining to genesis by accident", async () => {
    await expect(
      appendChainEntry({
        db: fakeDb([], { failOn: "select" }),
        table: "t",
        scopeColumn: "scope_id", tenantId: "t1",
        columns: {},
        fields: () => ({}),
      }),
    ).rejects.toThrow("read failed");
  });

  it("surfaces a failed insert", async () => {
    await expect(
      appendChainEntry({
        db: fakeDb([], { failOn: "insert" }),
        table: "t",
        scopeColumn: "scope_id", tenantId: "t1",
        columns: {},
        fields: () => ({}),
      }),
    ).rejects.toThrow("write failed");
  });
});

describe("verifyChain", () => {
  function chainOf(amounts: number[]): Row[] {
    const rows: Row[] = [];
    let prev = GENESIS_HASH;
    amounts.forEach((amount, i) => {
      const created_at = `2026-01-0${i + 1}T00:00:00.000Z`;
      const this_hash = chainHash(prev, { amount, createdAt: created_at });
      rows.push({ id: String(i + 1), scope_id: "t1", amount, prev_hash: prev, this_hash, created_at });
      prev = this_hash;
    });
    return rows;
  }

  it("accepts an intact chain", async () => {
    const out = await verifyChain<Row>({ db: fakeDb(chainOf([1, 2, 3])), table: "t", scopeColumn: "scope_id", tenantId: "t1", fieldsFromRow: fields });
    expect(out).toMatchObject({ chainIntact: true, entryCount: 3, brokenAtId: null });
  });

  it("accepts an empty chain", async () => {
    const out = await verifyChain<Row>({ db: fakeDb([]), table: "t", scopeColumn: "scope_id", tenantId: "t1", fieldsFromRow: fields });
    expect(out).toMatchObject({ chainIntact: true, entryCount: 0, brokenAtId: null });
  });

  // The property the whole design exists for: edit a value, the chain says so.
  it("names the entry whose contents were altered", async () => {
    const rows = chainOf([1, 2, 3]);
    rows[1].amount = 999;
    const out = await verifyChain<Row>({ db: fakeDb(rows), table: "t", scopeColumn: "scope_id", tenantId: "t1", fieldsFromRow: fields });
    expect(out.chainIntact).toBe(false);
    expect(out.brokenAtId).toBe("2");
  });

  it("names the entry whose link was altered", async () => {
    const rows = chainOf([1, 2, 3]);
    rows[2].prev_hash = "b".repeat(64);
    const out = await verifyChain<Row>({ db: fakeDb(rows), table: "t", scopeColumn: "scope_id", tenantId: "t1", fieldsFromRow: fields });
    expect(out.brokenAtId).toBe("3");
  });

  // The gotcha that is easy to miss: PostgREST returns
  // "...+00:00" where the hash was computed over "...Z". Handled in the
  // package so a caller cannot forget it.
  it("verifies rows whose timestamp came back in SQL database offset form", async () => {
    const rows = chainOf([1, 2]);
    rows.forEach((r) => {
      r.created_at = r.created_at.replace("Z", "+00:00");
    });
    const out = await verifyChain<Row>({ db: fakeDb(rows), table: "t", scopeColumn: "scope_id", tenantId: "t1", fieldsFromRow: fields });
    expect(out.chainIntact).toBe(true);
  });

  // PostgREST hands back data:null, not [], for some empty selects. Treating
  // that as a broken chain (or throwing on it) would be a false alarm on a
  // scope who simply has no entries yet.
  it("treats a null result set as an empty chain, not a fault", async () => {
    const out = await verifyChain<Row>({ db: fakeDb(null), table: "t", scopeColumn: "scope_id", tenantId: "t1", fieldsFromRow: fields });
    expect(out).toMatchObject({ chainIntact: true, entryCount: 0, brokenAtId: null });
    expect(out.entries).toEqual([]);
  });

  it("surfaces a failed read", async () => {
    await expect(
      verifyChain<Row>({ db: fakeDb([], { failOn: "select" }), table: "t", scopeColumn: "scope_id", tenantId: "t1", fieldsFromRow: fields }),
    ).rejects.toThrow("read failed");
  });
});

/**
 * A database where a COMPETITOR appends between our read and our insert.
 *
 * This is the real race, not a mock of an error code: the head genuinely moves
 * under us, so the assertions can check that the retry re-reads it and chains
 * behind the winner. `losses` is how many times we lose before winning.
 */
function racingDb(losses: number) {
  let head: string | null = null; // what a read returns; moves when we lose
  let attempts = 0;
  const inserted: Record<string, unknown>[] = [];
  return {
    inserted,
    get attempts() {
      return attempts;
    },
    from() {
      let payload: Record<string, unknown> | null = null;
      const builder: any = {
        select: () => builder,
        eq: () => builder,
        order: () => builder,
        limit: () => builder,
        insert: (row: Record<string, unknown>) => {
          payload = row;
          return builder;
        },
        maybeSingle: async () => ({ data: head ? { this_hash: head } : null, error: null }),
        single: async () => {
          attempts += 1;
          if (attempts <= losses) {
            // The competitor got there first: the head advances and our insert
            // collides on unique (scope_id, prev_hash).
            head = `competitor-head-${attempts}`;
            return { data: null, error: { code: "23505", message: "duplicate key" } };
          }
          inserted.push(payload as Record<string, unknown>);
          return { data: { id: "new", ...payload }, error: null };
        },
      };
      return builder;
    },
  };
}

describe("appendChainEntry under concurrency", () => {
  it("wins first time without retrying", async () => {
    const db = racingDb(0);
    await appendChainEntry<Row>({ db, table: "t", scopeColumn: "scope_id", tenantId: "t1", fields: () => ({ amount: 1 }), columns: { amount: 1 }, now: () => "2026-01-01T00:00:00.000Z" });
    expect(db.attempts).toBe(1);
    expect(db.inserted).toHaveLength(1);
  });

  it("retries after a 23505 and CHAINS BEHIND THE WINNER, not beside it", async () => {
    const db = racingDb(1);
    const out = await appendChainEntry<Row>({
      db,
      table: "t",
      scopeColumn: "scope_id", tenantId: "t1",
      fields: () => ({ amount: 1 }),
      columns: { amount: 1 },
      now: () => "2026-01-01T00:00:00.000Z",
    });
    expect(db.attempts).toBe(2);
    expect(db.inserted).toHaveLength(1);
    // The whole point: the stored entry points at the head the COMPETITOR left,
    // not the stale genesis we first read. A retry that reused the old prevHash
    // would be a fork with extra steps.
    expect(db.inserted[0].prev_hash).toBe("competitor-head-1");
    expect(out.prev_hash).toBe("competitor-head-1");
  });

  it("re-hashes on retry, so this_hash matches the new prev_hash", async () => {
    const db = racingDb(1);
    const out = await appendChainEntry<Row>({
      db,
      table: "t",
      scopeColumn: "scope_id", tenantId: "t1",
      fields: () => ({ amount: 7 }),
      columns: { amount: 7 },
      now: () => "2026-01-01T00:00:00.000Z",
    });
    expect(out.this_hash).toBe(chainHash("competitor-head-1", { amount: 7 }));
  });

  it("survives losing every race but the last", async () => {
    const db = racingDb(APPEND_RETRIES - 1);
    await appendChainEntry<Row>({ db, table: "t", scopeColumn: "scope_id", tenantId: "t1", fields: () => ({ amount: 1 }), columns: { amount: 1 }, now: () => "2026-01-01T00:00:00.000Z" });
    expect(db.attempts).toBe(APPEND_RETRIES);
    expect(db.inserted).toHaveLength(1);
  });

  it("gives up with ChainContentionError rather than looping forever", async () => {
    const db = racingDb(Number.POSITIVE_INFINITY);
    await expect(
      appendChainEntry<Row>({ db, table: "ledger_entry", scopeColumn: "scope_id", tenantId: "t9", fields: () => ({ amount: 1 }), columns: { amount: 1 }, now: () => "2026-01-01T00:00:00.000Z" }),
    ).rejects.toBeInstanceOf(ChainContentionError);
    expect(db.attempts).toBe(APPEND_RETRIES);
    // Nothing was written. Contention must never leave a partial row behind.
    expect(db.inserted).toHaveLength(0);
  });

  it("names the table and scope in the contention error, so a log line is actionable", async () => {
    const db = racingDb(Number.POSITIVE_INFINITY);
    const err = await appendChainEntry<Row>({ db, table: "ledger_entry", scopeColumn: "scope_id", tenantId: "t9", fields: () => ({ amount: 1 }), columns: { amount: 1 }, now: () => "2026-01-01T00:00:00.000Z" }).catch((e) => e);
    expect(err.table).toBe("ledger_entry");
    expect(err.tenantId).toBe("t9");
    expect(err.attempts).toBe(APPEND_RETRIES);
  });

  it("does NOT retry a non-23505 error — only a lost race is retryable", async () => {
    let attempts = 0;
    const db = {
      from() {
        const builder: any = {
          select: () => builder,
          eq: () => builder,
          order: () => builder,
          limit: () => builder,
          insert: () => builder,
          maybeSingle: async () => ({ data: null, error: null }),
          single: async () => {
            attempts += 1;
            return { data: null, error: { code: "23503", message: "fk violation" } };
          },
        };
        return builder;
      },
    };
    await expect(
      appendChainEntry<Row>({ db, table: "t", scopeColumn: "scope_id", tenantId: "t1", fields: () => ({ amount: 1 }), columns: { amount: 1 }, now: () => "2026-01-01T00:00:00.000Z" }),
    ).rejects.toMatchObject({ code: "23503" });
    expect(attempts).toBe(1);
  });
});

/**
 * THE QUERY THAT PICKS THE CHAIN HEAD, which no test could see.
 *
 * Every test above drives a fake whose builder is `order: () => builder`,
 * `eq: () => builder`, `select: () => builder` — the arguments are DISCARDED.
 * That is the right fake for asserting hash arithmetic and it is why the hash
 * arithmetic is well covered. It also means the suite could not distinguish
 * `ascending: false` from `ascending: true`, `"this_hash"` from `""`, or
 * `"scope_id"` from any other column, and mutation testing found all of it:
 * 20 survivors, every one inside these two queries or the contention error.
 *
 * WHY THIS IS NOT COSMETIC. `appendChainEntry` reads ONE row to learn the
 * chain head. If that read comes back ascending, it reads the OLDEST entry as
 * the head, computes `prev_hash` from it, and appends a second entry claiming
 * the same parent — a FORKED chain, which no hash check downstream
 * would call broken. Dropping `.eq("scope_id", …)` is worse: the head then
 * comes from whichever scope wrote last, so one scope's ledger chains onto
 * another's, and `verifyChain` scoped to either scope reports it intact.
 *
 * The `order("id", …)` tie-break is load-bearing for the same reason. Two
 * entries can share a `created_at` — `now()` has millisecond resolution and a
 * batch import writes faster than that — and without a deterministic second key
 * "the head" is whichever row SQL database happens to return first.
 */
function recordingDb(rows: Row[] | null) {
  const calls: Array<{ method: string; args: unknown[] }> = [];
  const api = {
    calls,
    from(table: string) {
      calls.push({ method: "from", args: [table] });
      const record =
        (method: string) =>
        (...args: unknown[]) => {
          calls.push({ method, args });
          return builder;
        };
      const builder: any = {
        select: record("select"),
        eq: record("eq"),
        order: record("order"),
        limit: record("limit"),
        insert: record("insert"),
        maybeSingle: async () => {
          const last = [...(rows ?? [])].sort((a, b) =>
            a.created_at < b.created_at ? 1 : a.created_at > b.created_at ? -1 : 0,
          )[0];
          return { data: last ? { this_hash: last.this_hash } : null, error: null };
        },
        single: async () => {
          const payload = calls.find((c) => c.method === "insert")?.args[0] as Record<
            string,
            unknown
          >;
          return { data: { id: "new", ...payload }, error: null };
        },
        then: (resolve: (v: unknown) => void) => resolve({ data: rows, error: null }),
      };
      return builder;
    },
  };
  return api;
}

/** The recorded calls up to the first `insert`, i.e. the head read. */
const headRead = (db: ReturnType<typeof recordingDb>) => {
  const end = db.calls.findIndex((c) => c.method === "insert");
  return end === -1 ? db.calls : db.calls.slice(0, end);
};

describe("appendChainEntry asks for the NEWEST entry, for THIS scope", () => {
  const append = (db: ReturnType<typeof recordingDb>) =>
    appendChainEntry<Row>({
      db: db as never,
      table: "ledger",
      scopeColumn: "scope_id", tenantId: "t1",
      fields: (createdAt) => ({ amount: 5, createdAt }),
      columns: { scope_id: "t1", amount: 5 },
      now: () => "2026-08-29T10:00:00.000Z",
    });

  it("reads only the head hash column, from the table it was given", async () => {
    const db = recordingDb([]);
    await append(db);
    expect(db.calls[0]).toStrictEqual({ method: "from", args: ["ledger"] });
    expect(headRead(db).find((c) => c.method === "select")?.args).toStrictEqual(["this_hash"]);
  });

  it("SCOPES the head read to the scope — the whole isolation guarantee", async () => {
    // Without this the head comes from whichever scope wrote last, so one
    // scope's ledger chains onto another's and verifyChain, scoped to either
    // scope, still reports both intact.
    const db = recordingDb([]);
    await append(db);
    expect(headRead(db).find((c) => c.method === "eq")?.args).toStrictEqual(["scope_id", "t1"]);
  });

  it("orders created_at DESCENDING, then id DESCENDING as the tie-break", async () => {
    // Ascending here reads the OLDEST entry as the head and forks the chain.
    // The id tie-break matters because two entries can share a created_at:
    // toISOString() has millisecond resolution and a batch writes faster.
    const db = recordingDb([]);
    await append(db);
    expect(headRead(db).filter((c) => c.method === "order").map((c) => c.args)).toStrictEqual([
      ["created_at", { ascending: false }],
      ["id", { ascending: false }],
    ]);
  });

  it("takes exactly one row — the head, not a page of candidates", async () => {
    const db = recordingDb([]);
    await append(db);
    expect(headRead(db).find((c) => c.method === "limit")?.args).toStrictEqual([1]);
  });
});

describe("verifyChain walks the chain FORWARDS", () => {
  const verify = (db: ReturnType<typeof recordingDb>) =>
    verifyChain<Row>({
      db: db as never,
      table: "ledger",
      scopeColumn: "scope_id", tenantId: "t1",
      fieldsFromRow: fields,
    });

  it("selects the whole row — it re-hashes fields, so it cannot project", async () => {
    const db = recordingDb([]);
    await verify(db);
    expect(db.calls.find((c) => c.method === "select")?.args).toStrictEqual(["*"]);
  });

  it("scopes to the scope, so one scope's chain is never walked into another's", async () => {
    const db = recordingDb([]);
    await verify(db);
    expect(db.calls.find((c) => c.method === "eq")?.args).toStrictEqual(["scope_id", "t1"]);
  });

  it("orders created_at ASCENDING, then id ASCENDING — the opposite of the head read", async () => {
    // Genesis first. Descending would walk the chain backwards and report a
    // perfectly good chain broken at its second entry, which is the alarm
    // firing on itself.
    const db = recordingDb([]);
    await verify(db);
    expect(db.calls.filter((c) => c.method === "order").map((c) => c.args)).toStrictEqual([
      ["created_at", { ascending: true }],
      ["id", { ascending: true }],
    ]);
  });
});

/**
 * The contention error's TEXT, and the default clock.
 *
 * The existing test asserts `err.table`, `err.attempts` and the `scope` id field —
 * the structured fields a caller branches on — and nothing asserts the message
 * or the name, so both could be emptied with the suite green. That matters
 * because this error's whole reason for existing is what it SAYS: its own class
 * comment is *"this one means 'someone else appended, your entry was not
 * written, and retrying is reasonable' — never 'the chain is broken'"*. An
 * operator reading a blank message on a tamper-evidence ledger has to assume
 * the worse of the two.
 */
describe("ChainContentionError says what happened, not merely that it happened", () => {
  const contend = () =>
    appendChainEntry<Row>({
      db: racingDb(Number.POSITIVE_INFINITY),
      table: "ledger_entry",
      scopeColumn: "scope_id", tenantId: "t9",
      fields: () => ({ amount: 1 }),
      columns: { amount: 1 },
      now: () => "2026-01-01T00:00:00.000Z",
    }).catch((e) => e);

  it("carries a message naming the table, the scope and the attempt count", async () => {
    const err = await contend();
    expect(err.message).toBe(
      `append to ledger_entry lost the race for scope t9's chain head ${APPEND_RETRIES} times; ` +
        `no entry was written`,
    );
  });

  it("SAYS no entry was written — the half that stops a false tamper alarm", async () => {
    // Both clauses are asserted above, but this one is called out on its own
    // because it is the clause an operator acts on. Losing it turns a retryable
    // 409 into what reads like a broken chain.
    expect((await contend()).message).toContain("no entry was written");
  });

  it("is identifiable by name after crossing a serialization boundary", async () => {
    // `instanceof` does not survive a worker boundary or a structured clone;
    // `name` is what a log consumer and an HTTP mapper actually match on.
    const err = await contend();
    expect(err.name).toBe("ChainContentionError");
    expect(err).toBeInstanceOf(ChainContentionError);
  });
});

describe("the default clock", () => {
  it("stamps a real ISO-8601 instant when no `now` is injected", async () => {
    // Every other test injects `now`, so the default parameter was never once
    // executed and could have been deleted — leaving `created_at` undefined in
    // the inserted row and in the hash that is supposed to fix it in time.
    const db = fakeDb([]);
    const before = Date.now();
    await appendChainEntry<Row>({
      db,
      table: "ledger",
      scopeColumn: "scope_id", tenantId: "t1",
      fields: (createdAt) => ({ amount: 1, createdAt }),
      columns: { scope_id: "t1", amount: 1 },
    });
    const createdAt = db.inserted[0]!.created_at as string;
    expect(createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    const stamped = Date.parse(createdAt);
    expect(Number.isNaN(stamped)).toBe(false);
    expect(stamped).toBeGreaterThanOrEqual(before);
    expect(stamped).toBeLessThanOrEqual(Date.now());
  });
});

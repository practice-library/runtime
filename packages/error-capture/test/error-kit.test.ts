import { describe, expect, it } from "vitest";
import { captureAppError, describeError, errorRecorder, fingerprint, verifyRecorder, type ErrorDb } from "../src/index.js";

/**
 * The assertion that carries this package is the COLLISION one: factory's
 * original fingerprint was sha256(route:message), which is safe while exactly
 * one app writes app_error and silently wrong the moment a second does, because
 * the column is `unique` and record_app_error upserts on it. Two apps failing on
 * /api/health would have merged into one row with a doubled count and the wrong
 * route. That is the bug this extraction had to avoid, so it is tested directly.
 */

function fakeDb(behaviour: "ok" | "rpc-error" | "throws" = "ok") {
  const calls: Array<{ fn: string; params: Record<string, unknown> }> = [];
  return {
    calls,
    async rpc(fn: string, params: Record<string, unknown>) {
      calls.push({ fn, params });
      if (behaviour === "throws") throw new Error("network down");
      if (behaviour === "rpc-error") return { error: "function record_app_error does not exist" };
      return {};
    },
  };
}

describe("fingerprint", () => {
  it("is stable for the same app, route and message", async () => {
    expect(await fingerprint("factory", "/a", "boom")).toBe(await fingerprint("factory", "/a", "boom"));
  });

  it("SEPARATES APPS — the whole reason this takes an app argument", async () => {
    const a = await fingerprint("factory", "/api/health", "boom");
    const b = await fingerprint("education", "/api/health", "boom");
    expect(a).not.toBe(b);
  });

  it("separates routes", async () => {
    expect(await fingerprint("factory", "/a", "boom")).not.toBe(await fingerprint("factory", "/b", "boom"));
  });

  it("separates messages", async () => {
    expect(await fingerprint("factory", "/a", "one")).not.toBe(await fingerprint("factory", "/a", "two"));
  });

  it("is a sha256 hex digest", async () => {
    expect(await fingerprint("f", "/a", "m")).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe("describeError", () => {
  it("takes message and stack from an Error", () => {
    const d = describeError(new Error("boom"));
    expect(d.message).toBe("boom");
    expect(typeof d.stack).toBe("string");
  });

  it("stringifies a non-Error, with no stack", () => {
    expect(describeError("a plain string")).toEqual({ message: "a plain string", stack: null });
  });

  it("survives null", () => {
    expect(describeError(null).message).toBe("null");
  });

  /**
   * THE ARM THAT USED TO SAY NOTHING.
   *
   * supabase-js rejects with a PLAIN OBJECT, not an `Error`. `String({})` is
   * `"[object Object]"`, so every PostgREST failure in the fleet recorded a row
   * that named no fault, with a null stack, while the count ticked up.
   * One service answered 500 on every request in
   * production, and the recorded error said nothing about why.
   */
  it("names the fault in a PostgREST rejection instead of [object Object]", () => {
    const d = describeError({
      code: "PGRST202",
      message: "Could not find the function public.check_and_record_rate_limit",
      details: "Key (email)=(someone@example.com) already exists",
      hint: "Perhaps you meant to call another function",
    });
    expect(d.message).toContain("code=PGRST202");
    expect(d.message).toContain("Could not find the function");
    expect(d.message).toContain("hint=");
    expect(d.message).not.toBe("[object Object]");
    expect(d.stack).toBeNull();
  });

  it("leaves `details` OUT, because that is where Postgres puts the values", () => {
    // A unique-violation's detail is literally the offending row. `app_error`
    // is a long-lived, deduplicated operator table and `/` makes real
    // customer PII a permanent human gate — `code` + `message` names the
    // fault, `details` names the customer.
    const d = describeError({
      code: "23505",
      message: "duplicate key value violates unique constraint",
      details: "Key (email)=(someone@example.com) already exists",
    });
    expect(d.message).not.toContain("someone@example.com");
    expect(d.message).not.toContain("details=");
    expect(d.message).toContain("23505");
  });

  it("falls back to JSON for an object it does not recognise", () => {
    expect(describeError({ weird: 1, nested: { a: true } }).message).toBe(
      '{"weird":1,"nested":{"a":true}}',
    );
  });

  it("does not throw on a cycle — an error recorder must not have a second failure", () => {
    const cyclic: Record<string, unknown> = { a: 1 };
    cyclic.self = cyclic;
    // `JSON.stringify` throws here; the point is that this returns SOMETHING.
    expect(() => describeError(cyclic)).not.toThrow();
    expect(describeError(cyclic).message).toBe("[object Object]");
  });

  it("does not throw on a BigInt, which JSON.stringify also refuses", () => {
    expect(() => describeError({ n: 1n })).not.toThrow();
  });

  it("clamps a long message, so one row cannot swamp the table it is read from", () => {
    const long = describeError({ code: "X", message: "y".repeat(2000) });
    expect(long.message.length).toBe(500);
    expect(long.message.endsWith("…")).toBe(true);
  });

  it("clamps an Error's message too, and keeps its stack whole", () => {
    // The stack is NOT clamped: it is the diagnostic payload and is stored in
    // its own column, where length costs nothing a reader pays.
    const e = new Error("z".repeat(2000));
    const d = describeError(e);
    expect(d.message.length).toBe(500);
    expect((d.stack ?? "").length).toBeGreaterThan(0);
  });

  it("prefers the Error path when a rejection is BOTH an Error and field-shaped", () => {
    // Ordering, pinned: a future supabase-js whose PostgrestError extends Error
    // must take the stack-bearing path rather than the field-scraping one.
    class PgError extends Error {
      code = "PGRST202";
    }
    const d = describeError(new PgError("boom"));
    expect(d.message).toBe("boom");
    expect(d.stack).not.toBeNull();
  });
});

describe("captureAppError", () => {
  it("calls record_app_error with the fingerprint, message, route and stack", async () => {
    const db = fakeDb();
    const r = await captureAppError({ db, app: "factory", error: new Error("boom"), route: "/api/x" });
    expect(r.recorded).toBe(true);
    expect(db.calls).toHaveLength(1);
    expect(db.calls[0].fn).toBe("record_app_error");
    expect(db.calls[0].params.p_message).toBe("boom");
    expect(db.calls[0].params.p_route).toBe("/api/x");
    expect(db.calls[0].params.p_fingerprint).toBe(await fingerprint("factory", "/api/x", "boom"));
  });

  it("puts the app into context, so a row is readable and not just distinct", async () => {
    const db = fakeDb();
    await captureAppError({ db, app: "education", error: new Error("boom"), route: "/r", context: { tenantId: "t1" } });
    expect(db.calls[0].params.p_context).toEqual({ app: "education", tenantId: "t1" });
  });

  it("defaults a missing route to 'unknown' rather than dropping the row", async () => {
    const db = fakeDb();
    await captureAppError({ db, app: "factory", error: new Error("boom") });
    expect(db.calls[0].params.p_route).toBe("unknown");
  });

  // NEVER THROWS is the contract: this runs alongside Sentry's capture in
  // onRequestError and must not mask the original error or crash the handler.
  it("does not throw when the client throws", async () => {
    const r = await captureAppError({ db: fakeDb("throws"), app: "factory", error: new Error("boom") });
    expect(r).toMatchObject({ recorded: false, reason: "threw" });
  });

  it("does not throw when the RPC returns an error", async () => {
    const r = await captureAppError({ db: fakeDb("rpc-error"), app: "factory", error: new Error("boom") });
    expect(r).toMatchObject({ recorded: false, reason: "rpc-error" });
  });

  // The diagnosis half. app_error sat empty for weeks and nobody could tell
  // whether that meant "healthy" or "the recorder is broken", because the old
  // implementation swallowed the answer along with the failure.
  it("REPORTS which failure happened, so silence is distinguishable from health", async () => {
    const broken = await captureAppError({ db: fakeDb("rpc-error"), app: "f", error: new Error("x") });
    expect(broken.recorded === false && broken.detail).toContain("does not exist");
  });

  it("reports the fingerprint on success, so a caller can look the row up", async () => {
    const r = await captureAppError({ db: fakeDb(), app: "f", error: new Error("x"), route: "/r" });
    expect(r.recorded === true && r.fingerprint).toBe(await fingerprint("f", "/r", "x"));
  });
});

describe("verifyRecorder", () => {
  it("writes a clearly-marked self-check row", async () => {
    const db = fakeDb();
    const r = await verifyRecorder(db, "factory");
    expect(r.recorded).toBe(true);
    expect(db.calls[0].params.p_route).toBe("/__error-capture/self-check");
    expect(db.calls[0].params.p_context).toMatchObject({ app: "factory", selfCheck: true });
  });

  it("is idempotent — the same fingerprint every time, so it bumps one row", async () => {
    const db = fakeDb();
    await verifyRecorder(db, "factory");
    await verifyRecorder(db, "factory");
    expect(db.calls[0].params.p_fingerprint).toBe(db.calls[1].params.p_fingerprint);
  });

  it("surfaces a broken recorder instead of swallowing it", async () => {
    const r = await verifyRecorder(fakeDb("rpc-error"), "factory");
    expect(r.recorded).toBe(false);
  });
});

/**
 * Seven survivors, six of them on one line: the guard that decides whether the
 * RPC's return value is reporting an error. Every existing test fed it either
 * a clean result or a well-formed `{error}` object, so each arm of
 * `result && typeof result === "object" && "error" in result && result.error`
 * could be deleted or inverted with nothing to notice.
 *
 * That guard is the whole reason this package exists. 's finding was
 * that `captureAppError` swallows everything, so a missing RPC, an RLS refusal
 * and a healthy app all present as identical silence. Getting this guard wrong
 * in either direction restores exactly that silence — either by calling a real
 * failure `recorded: true`, or by calling every success a failure.
 */
describe("deciding whether the RPC reported an error", () => {
  const rpcReturning = (value: unknown) => ({ rpc: async () => value }) as never;

  const capture = (db: unknown) =>
    captureAppError({ db: db as never, app: "shell", error: new Error("boom"), route: "/x" });

  it("reports rpc-error for a well-formed error result", async () => {
    const out = await capture(rpcReturning({ error: { message: "no such function" } }));
    expect(out.recorded).toBe(false);
    expect(out.recorded === false && out.reason).toBe("rpc-error");
  });

  it("treats UNDEFINED as success — a client that returns nothing has not failed", async () => {
    // `result && ...` mutated away makes `undefined` reach `"error" in result`,
    // which THROWS, and the catch reports "threw" — a healthy write reported
    // as a failure.
    expect((await capture(rpcReturning(undefined))).recorded).toBe(true);
  });

  it("treats a NON-OBJECT result as success rather than probing it", async () => {
    // `typeof result === "object"` mutated to `true` sends a string into
    // `"error" in result`, which also throws.
    for (const value of ["ok", 0, 42, true]) {
      expect((await capture(rpcReturning(value))).recorded).toBe(true);
    }
  });

  it("treats an object with NO error key as success", async () => {
    // The `"error" in result` arm. Supabase returns `{ data, error: null }` on
    // success, and plenty of clients return a bare payload.
    expect((await capture(rpcReturning({ data: { id: 1 } }))).recorded).toBe(true);
  });

  it("treats an explicitly NULL error as success — the key exists and says nothing is wrong", async () => {
    // `result.error` is the last arm, and the one that matters most in
    // practice: `{ data, error: null }` is supabase-js's ordinary success
    // shape. Reading the KEY's presence alone would call every successful
    // write a failure, and this package would report the whole app broken.
    expect((await capture(rpcReturning({ data: null, error: null }))).recorded).toBe(true);
    expect((await capture(rpcReturning({ error: undefined }))).recorded).toBe(true);
  });

  it("reports a TRUTHY non-object error too, stringified", async () => {
    const out = await capture(rpcReturning({ error: "PGRST202" }));
    expect(out.recorded).toBe(false);
    expect(out.recorded === false && out.detail).toContain("PGRST202");
  });
});

describe("verifyRecorder's probe row is clearly marked as a probe", () => {
  it("writes a message that says it is not a real failure", async () => {
    // The message survived being blanked to "". It is the one thing an
    // operator sees when this row turns up in a dashboard next to genuine
    // errors, and an unmarked probe row is an incident nobody can dismiss.
    const seen: Array<Record<string, unknown>> = [];
    const db = {
      rpc: async (_fn: string, args: Record<string, unknown>) => {
        seen.push(args);
        return { error: null };
      },
    };
    const out = await verifyRecorder(db as never, "shell");
    expect(out.recorded).toBe(true);
    expect(String(seen[0]?.["p_message"])).toContain("self-check");
    expect(String(seen[0]?.["p_message"])).toContain("not a real failure");
    expect(seen[0]?.["p_route"]).toBe("/__error-capture/self-check");
  });
});

/**
 * The binding four apps were each writing out, and the property that
 * made copying it dangerous.
 */
describe("errorRecorder", () => {
  const okDb = () => ({ rpc: async () => ({}) }) as unknown as ErrorDb;

  it("folds the app name into the fingerprint, so two apps on one route stay distinct", async () => {
    const seen: Record<string, unknown>[] = [];
    const db = () => ({ rpc: async (_n: string, args: Record<string, unknown>) => { seen.push(args); return {}; } }) as unknown as ErrorDb;
    const a = await errorRecorder("agriculture", db).captureAppError({ error: new Error("boom"), route: "/api/health" });
    const b = await errorRecorder("education", db).captureAppError({ error: new Error("boom"), route: "/api/health" });
    expect(a.recorded).toBe(true);
    expect(b.recorded).toBe(true);
    expect(seen[0].p_fingerprint).not.toBe(seen[1].p_fingerprint);
  });

  it("NEVER THROWS when the db thunk itself throws — the reason db is a thunk", async () => {
    // This is the whole point of the extraction. `supabaseAdmin()` throws when
    // env vars are missing; passing it as a VALUE would throw in the argument
    // position, before any guard here could catch it. As a thunk there is no
    // argument position left to throw from.
    const boom = () => { throw new Error("SUPABASE_URL is not set"); };
    const r = errorRecorder("shell", boom as unknown as () => ErrorDb);
    for (const result of [
      await r.captureAppError({ error: new Error("x"), route: "/r" }),
      await r.verifyRecorder(),
    ]) {
      expect(result.recorded).toBe(false);
      expect(result).toMatchObject({ reason: "threw" });
      expect((result as { detail: string }).detail).toContain("SUPABASE_URL");
    }
  });

  it("failResponse RECORDS the failure, with the route and the real error", async () => {
    // Without this, `ArrowFunction -> () => undefined` and `ObjectLiteral -> {}`
    // both survive: every other assertion here is about the RESPONSE, so a
    // failResponse that answers correctly and records nothing looks identical.
    // Recording is the half that exists for the operator.
    const seen: Record<string, unknown>[] = [];
    const db = () => ({ rpc: async (_n: string, args: Record<string, unknown>) => { seen.push(args); return {}; } }) as unknown as ErrorDb;
    await errorRecorder("factory", db).failResponse(new Error("disk on fire"), "Could not save.", "/api/save", 503);
    expect(seen).toHaveLength(1);
    expect(seen[0].p_route).toBe("/api/save");
    expect(seen[0].p_message).toContain("disk on fire");
    expect(seen[0].p_context).toMatchObject({ app: "factory" });
  });

  it("...and failResponse still ANSWERS when the recorder is broken", async () => {
    // A route that failed must answer the caller whatever the recorder did.
    // If this ever throws instead, a 500 becomes a hung request.
    const boom = () => { throw new Error("no db"); };
    const res = await errorRecorder("factory", boom as unknown as () => ErrorDb)
      .failResponse(new Error("x"), "Something went wrong.", "/api/x");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong." });
  });

  it("failResponse carries the caller's status and never leaks the raw error", async () => {
    const res = await errorRecorder("factory", okDb)
      .failResponse(new Error("SECRET token=abc123"), "Could not save.", "/api/save", 503);
    expect(res.status).toBe(503);
    expect(res.headers.get("content-type")).toContain("application/json");
    const body = await res.text();
    expect(body).toBe(JSON.stringify({ error: "Could not save." }));
    expect(body).not.toContain("abc123");
  });

  it("verifyRecorder writes the self-check row through the same guard", async () => {
    const seen: Record<string, unknown>[] = [];
    const db = () => ({ rpc: async (_n: string, args: Record<string, unknown>) => { seen.push(args); return {}; } }) as unknown as ErrorDb;
    const r = await errorRecorder("shell", db).verifyRecorder();
    expect(r.recorded).toBe(true);
    expect(seen[0].p_route).toBe("/__error-capture/self-check");
    expect(seen[0].p_context).toMatchObject({ app: "shell", selfCheck: true });
  });

  it("reports an rpc error rather than claiming the row landed", async () => {
    const db = () => ({ rpc: async () => ({ error: "permission denied" }) }) as unknown as ErrorDb;
    const r = await errorRecorder("shell", db).captureAppError({ error: new Error("x") });
    expect(r).toMatchObject({ recorded: false, reason: "rpc-error", detail: "permission denied" });
  });

  it("exposes the app name it was built with", () => {
    expect(errorRecorder("agriculture", okDb).app).toBe("agriculture");
  });
});

/**
 * `describeError`'s edges, which nothing asserted.
 *
 * Surfaced by mutation while adopting the recorder: five mutants survived here,
 * all in the path that turns a NON-`Error` throw into something an operator can
 * read. That path matters most exactly when things are worst — a PostgREST
 * error object, a thrown string, a cyclic object — and it is the one an
 * `Error`-only test suite never reaches.
 */
describe("describeError — the non-Error paths", () => {
  it("skips an EMPTY postgrest field rather than recording `code=`", () => {
    // Kills `value.length > 0` -> `>= 0` and the whole-condition mutant: without
    // the length check every empty field is recorded as noise, and an operator
    // reads `code= details= hint=` instead of the one field that was set.
    expect(describeError({ code: "", message: "boom", details: "", hint: "" }).message).toBe(
      "message=boom",
    );
  });

  it("falls through to JSON when NO postgrest field is set", () => {
    // Kills `parts.length > 0` -> `parts.length > ""`: with no recognised field
    // the object must still say something better than "[object Object]".
    expect(describeError({ weird: 1 }).message).toBe('{"weird":1}');
  });

  it("prefers the recognised fields over the JSON dump when both are possible", () => {
    const out = describeError({ code: "23505", message: "duplicate key", extra: "ignored" });
    expect(out.message).toBe("code=23505 message=duplicate key");
    expect(out.message).not.toContain("ignored");
  });

  it("survives a value JSON.stringify THROWS on — the second failure a recorder must not have", () => {
    const cyclic: Record<string, unknown> = {};
    cyclic.self = cyclic;
    expect(describeError(cyclic).message).toBe("[object Object]");
    expect(describeError({ n: 1n }).message).toBe("[object Object]");
  });

  it("handles JSON.stringify returning UNDEFINED, not just throwing", () => {
    // `JSON.stringify` answers `undefined` — it does not throw — for an object
    // whose `toJSON` returns undefined. That is why `typeof json === "string"`
    // is not redundant with the try/catch around it: without the check, `clamp`
    // reads `.length` off `undefined` and THROWS, inside the one function in
    // this package that must never throw. Verified by mutation: removing the
    // check is the last surviving mutant here, and this is the input that
    // distinguishes it.
    const sneaky = { toJSON: () => undefined };
    expect(JSON.stringify(sneaky)).toBeUndefined();
    expect(describeError(sneaky).message).toBe("[object Object]");
  });

  it("clamps a long message and marks the truncation, at the boundary", () => {
    // Kills `length > MESSAGE_MAX` -> `>= MESSAGE_MAX`: a message of exactly
    // the maximum must pass through untouched, or every maximum-length message
    // is silently reported as truncated.
    //
    // The boundary is DERIVED from behaviour rather than imported: exporting the
    // constant just so a test could read it would make it a public API with no
    // caller, which `check-export-adoption` correctly refuses — and a test that
    // hard-codes 500 beside the code passes when the two drift together.
    const limit = describeError(new Error("z".repeat(10_000))).message.length;
    const exact = "x".repeat(limit);
    expect(describeError(new Error(exact)).message).toBe(exact);
    expect(describeError(new Error(exact)).message).not.toContain("…");
    const over = "y".repeat(limit + 1);
    const clamped = describeError(new Error(over)).message;
    expect(clamped).toHaveLength(limit);
    expect(clamped.endsWith("…")).toBe(true);
  });
});

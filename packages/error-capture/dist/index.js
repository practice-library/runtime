/**
 * @practice-library/error-capture — uncaught server errors, recorded where an operator can see them.
 *
 * Every uncaught failure requires a `service_error` row. Measured
 * 2026-08-22: the table had **zero rows since it was created**, and the
 * reason was not that nothing had failed. Only one app had an
 * `instrumentation.ts` at all — the others had no
 * uncaught-error capture of any kind, so two thirds of the fleet could fail all
 * day and the observability the autonomy model rests on would stay empty and
 * look healthy.
 *
 * This is the `error-capture` package, one of the extraction jobs that has sat
 * `pending` in `orchestration_jobs` since 2026-08-07. Extracted rather than
 * copied, because "copying shared code between apps is a constitution
 * violation."
 *
 * WHY THE FINGERPRINT TAKES AN `app`, when the original did not.
 * `app_error.fingerprint` is `unique`, and `record_app_error` upserts on it. The
 * original digest was `sha256(route:message)`, which is safe while exactly one
 * app writes the table. The moment a second one does, two apps failing on
 * `/api/health` with the same message COLLIDE INTO ONE ROW — the count doubles,
 * `route` and `stack` are overwritten by whichever wrote last, and an operator
 * reading `/operators/errors` sees one problem where there are two, attributed
 * to the wrong app. Folding `app` into the digest fixes that with no schema
 * change, which matters because adding a column to the shared project is
 * and this fix should not wait on a grant. `app` also goes into `context` so the
 * attribution is readable, not just implied by a hash.
 *
 * The original's existing rows are not a migration concern: the table is empty.
 */
/**
 * Stable digest for `(app, route, message)`.
 *
 * Web Crypto (`globalThis.crypto.subtle`), never `node:crypto`. This module is
 * reachable from `instrumentation.ts`'s `onRequestError`, which Next.js loads for
 * BOTH the nodejs and edge runtimes, and a `node:`-scheme import there breaks the
 * edge bundle outright — an app hit this live in dev, where every route 500'd
 * with "UnhandledSchemeError: Reading from 'node:crypto' is not handled by
 * plugins". The comment is carried across from the fork because the constraint is.
 */
export async function fingerprint(app, route, message) {
    const data = new TextEncoder().encode(`${app}:${route}:${message}`);
    const digest = await crypto.subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
}
/**
 * The longest message this will produce. `app_error.message` is also what a
 * human reads in a list, and an unbounded blob makes the row unreadable and the
 * table expensive — the same reasoning the telemetry package applies to its
 * `detail`.
 */
const MESSAGE_MAX = 500;
/**
 * The PostgREST error fields worth keeping, in the order a reader wants them.
 *
 * `details` IS DELIBERATELY ABSENT, and it is the one a diagnostician misses
 * most — so the reason is here rather than in a commit nobody reads. Postgres
 * puts the offending VALUES in it: a unique-violation's detail is literally
 * `Key (email)=(someone@example.com) already exists`. `app_error` is an
 * operator table this repo treats as long-lived and deduplicated, and
 * `/` makes real customer PII a permanent human gate. `code` plus
 * `message` names the fault; `details` names the customer. When a diagnosis
 * genuinely needs the values, the Postgres logs have them under access control
 * that this table does not have.
 */
const PG_FIELDS = ["code", "message", "hint"];
/**
 * Message and stack from anything a `catch` can receive, including non-Errors.
 *
 * THE NON-ERROR ARM USED TO BE `String(error)`, AND THAT IS HOW AN
 * OUTAGE STAYED INVISIBLE. supabase-js rejects with a PLAIN OBJECT, not an
 * `Error`: `{ code, message, details, hint }`. `String({})` is
 * `"[object Object]"`, so every PostgREST failure in the fleet recorded a row
 * that said nothing, with a null stack, and the count ticked up while the cause
 * stayed unknowable.
 *
 * One service answered 500 on every request in production, with
 * `app_error` recording `[object Object]` each time. **The alarm channel was
 * the broken part**, which is a failure this network has already paid for once
 * (see the note on the failure description) and is the reason this arm is worth
 * more than three lines.
 *
 * ORDER MATTERS. `Error` first, because a `PostgrestError` subclassing `Error`
 * in a future supabase-js should take the stack-bearing path rather than the
 * field-scraping one.
 */
export function describeError(error) {
    if (error instanceof Error) {
        return { message: clamp(error.message), stack: error.stack ?? null };
    }
    if (error !== null && typeof error === "object") {
        const source = error;
        const parts = [];
        for (const field of PG_FIELDS) {
            const value = source[field];
            if (typeof value === "string" && value.length > 0)
                parts.push(`${field}=${value}`);
        }
        if (parts.length > 0)
            return { message: clamp(parts.join(" ")), stack: null };
        // Not a shape we recognise. JSON is still worth more than "[object Object]"
        // — and it can THROW on a cycle or a BigInt, which is exactly the kind of
        // second failure an error recorder must not have.
        try {
            const json = JSON.stringify(error);
            // This check's mutant SURVIVES and is proved equivalent, because
            // the `catch` below absorbs the difference: `JSON.stringify` answers
            // `undefined` (it does not throw) for an object whose `toJSON` returns
            // undefined, and without the check `clamp(undefined)` reads `.length` off
            // it and throws — inside this try, so it falls through to `String(error)`
            // and yields the same "[object Object]". Verified by hand: `if (true)`
            // here leaves all 47 assertions passing. The check is kept because
            // relying on a thrown TypeError for control flow, inside the one function
            // in this package that must never throw, is a worse way to be right.
            if (typeof json === "string")
                return { message: clamp(json), stack: null };
        }
        catch {
            // fall through to String()
        }
    }
    return { message: clamp(String(error)), stack: null };
}
function clamp(message) {
    return message.length > MESSAGE_MAX ? `${message.slice(0, MESSAGE_MAX - 1)}…` : message;
}
/**
 * Records one uncaught error. **Never throws.**
 *
 * A failure to record an error must not mask the original error or crash the
 * handler that called it — this runs alongside Sentry's own capture in
 * `onRequestError`, which must never be blocked by this workaround.
 *
 * The silent catch is why `recordFailure` exists below: swallowing everything is
 * correct at the call site and terrible for diagnosis, because a recorder that is
 * broken in an environment looks exactly like an app that never fails. `app_error`
 * being empty for weeks was indistinguishable from healthy for precisely this
 * reason. The return value says which happened, so a caller that CAN report
 * (a cron, a test, a health route) is able to.
 */
export async function captureAppError(params) {
    const { message, stack } = describeError(params.error);
    const route = params.route ?? "unknown";
    const app = params.app;
    try {
        const fp = await fingerprint(app, route, message);
        const result = (await params.db.rpc("record_app_error", {
            p_fingerprint: fp,
            p_message: message,
            p_route: route,
            p_stack: stack,
            // `app` is duplicated into context deliberately: the fingerprint makes
            // rows distinct, context makes them readable.
            p_context: { app, ...(params.context ?? {}) },
        }));
        if (result && typeof result === "object" && "error" in result && result.error) {
            return { recorded: false, reason: "rpc-error", detail: String(result.error) };
        }
        return { recorded: true, fingerprint: fp };
    }
    catch (err) {
        return { recorded: false, reason: "threw", detail: describeError(err).message };
    }
}
/**
 * Proves the recorder actually works in this environment, for a caller that can
 * surface the answer.
 *
 * The point is the failure mode found here: `captureAppError` swallows
 * everything, so a missing `record_app_error`, an RLS refusal or an unapplied
 * migration all present as silence — the same silence as a healthy app. This
 * writes one clearly-marked probe row and reports whether it landed, so
 * "the recorder is fine and nothing has failed" can be distinguished from
 * "the recorder is broken and we cannot tell".
 *
 * Safe to call repeatedly: the fingerprint is constant, so `record_app_error`'s
 * upsert bumps one row's count rather than accumulating rows.
 */
export async function verifyRecorder(db, app) {
    return captureAppError({
        db,
        app,
        error: new Error("error-capture self-check — not a real failure"),
        route: "/__error-capture/self-check",
        context: { selfCheck: true },
    });
}
export function errorRecorder(app, db) {
    const guard = async (run) => {
        try {
            return await run(db());
        }
        catch (err) {
            return { recorded: false, reason: "threw", detail: describeError(err).message };
        }
    };
    return {
        app,
        captureAppError: (params) => guard((client) => captureAppError({ db: client, app, ...params })),
        verifyRecorder: () => guard((client) => verifyRecorder(client, app)),
        async failResponse(err, sentence, route, status = 500) {
            await guard((client) => captureAppError({ db: client, app, error: err, route })).catch(() => { });
            return new Response(JSON.stringify({ error: sentence }), {
                status,
                headers: { "content-type": "application/json; charset=utf-8" },
            });
        },
    };
}

// The fleet's datasets. Two, and the count is the point.
//
// Slot order here IS the contract with every query ever run against these
// datasets — see `dataset.ts` for why AE gives you no second chance at it.
// APPENDING a field is safe (old rows read `null`); REORDERING or REUSING a
// slot silently rewrites the meaning of every row already stored, and those
// rows cannot be corrected, only waited out.
//
// WHY THERE IS NO `easyly_errors`. An uncaught error IS a request with a 500,
// so it rides `easyly_requests` with `outcome = 'error'`. A separate dataset
// would mean the error rate and the request rate live in two places that have
// to be joined to answer "what fraction of requests failed" — which is the one
// question they exist for. `public.app_error` keeps its deduplicated ROW per
// distinct error, and that stays in Supabase deliberately: it is a record an
// operator works from, not exhaust. The two are complementary and the split is
// the whole design — the deduped row says WHAT is broken, the dataset says HOW
// OFTEN, which `app_error`'s never-aged count cannot.
import { defineDataset } from "./dataset.js";
/**
 * One point per served request, from every Worker in the fleet.
 *
 * `index1` is the app, not the route. AE samples by index, and there are four
 * apps against an unbounded number of routes — an index with high cardinality
 * gets sampled into uselessness, which is the documented failure mode rather
 * than a guess.
 *
 * `route` is the router's PATTERN, never the resolved path (the sibling package's `match()` gained
 * `pattern` for exactly this): `/enter/:tenantId`
 * is one value, `/enter/<uuid>` is one value per tenant.
 */
// THE TWO SCHEMA OBJECTS BELOW REPORT SURVIVED MUTANTS AND ARE NOT UNTESTED
// They are module-scope `export const`s, so every mutant in them is
// STATIC, and `ignoreStatic` is deliberately unset — the blind spot recorded at
// earlier and hit again since. Verified by hand rather
// than assumed: setting `dataset: ""` here fails a test. `test/sql.test.ts`'s
// "every dataset's slot list, spelled out" pins both schemas literally, and its
// last case fails if a third schema is declared without joining them.
//
// That block exists because the FIRST version of this pinning was derived, not
// literal, and derived assertions cannot see the thing they derive from:
// `JOBS.index` could be emptied with all 118 tests passing.
export const REQUESTS = defineDataset({
    dataset: "easyly_requests",
    index: "app",
    // Identity first, free-form last — the 16 KB blob budget is spent left to
    // right, so a long `detail` is truncated before it can cost `route`.
    blobs: ["app", "route", "method", "outcome", "detail", "referrer_host", "country", "client_kind"],
    // The three phase timings, APPENDED.
    //
    // Appending is the one safe edit this file's own header names: old rows read
    // `null` for a slot that did not exist when they were written, and no
    // existing slot changes meaning. They are added at the END for that reason
    // and must stay there.
    //
    // WHY THEY EXIST. A change replaced a GoTrue round trip with local JWT
    // verification, and measuring from OUTSIDE said it saved nothing: the
    // server-side delta came back at a 1.64 s median against the 1.2-1.5 s the
    // call had been measured at. Outside measurement cannot say whether that is
    // verification, the key lookup, the remaining Supabase query, or something
    // else entirely — and guessing produced a confident number that did not
    // survive contact with production once already.
    //
    // On the SAME point as `duration_ms` deliberately, not in a second dataset:
    // the residual `duration_ms - (verify + memberships)` is exactly the
    // unaccounted time, and a join would put that subtraction across two rows.
    //
    // `jwks_ms` is NESTED inside `verify_ms` — it is the key lookup the verifier
    // calls out to — so the three do not sum to the whole. Stated here because a
    // reader summing them and finding an overlap would otherwise assume a bug.
    // The three ACQUISITION fields, appended for the same reason and
    // under the same rule as the phase timings below: old rows read `null`, and
    // no existing slot changes meaning.
    //
    // THEY SIT AFTER `detail`, WHICH BREAKS THIS SCHEMA'S OWN "free-form last"
    // RULE, and the conflict is resolved rather than ignored. Slot order is
    // permanent — inserting them before `detail` would silently rewrite the
    // meaning of every row already stored — so appending is the only safe
    // placement, and it puts three short fields behind the one unbounded one on
    // a budget spent left to right. `requestEvent` therefore CAPS `detail`
    // (see `events.ts`), which costs nothing real — every detail this fleet
    // writes is a short tag like "no route" — and makes it arithmetically
    // impossible for the tail to be starved.
    //
    // WHY THEY WERE MISSING AND WHY IT MATTERED. `easyly_requests` could already
    // answer "how many reached `/` and how many went on to `/login`" — the funnel
    // was never the gap. What it could not answer is the two questions that
    // decide whether a landing page is working at all:
    //
    //   1. WHERE DID THEY COME FROM. Without a referrer there is no difference
    //      between a visit from a WhatsApp forward, a search result and somebody
    //      typing the domain, so nothing can be attributed to anything.
    //   2. WAS IT A PERSON. A sitemap was added and a robots.txt that points
    //      at it, which by design INCREASES crawler traffic. Without a way to
    //      separate it, that change would inflate every count on the page it was
    //      meant to help measure — an improvement that makes the numbers worse
    //      while looking like growth.
    //
    // `referrer_host` IS THE HOST, NEVER THE FULL REFERRER, and that is a privacy
    // decision rather than a space one. A full `Referer` carries the path and
    // query of the page somebody came FROM, which routinely contains search
    // terms, session ids and tokens; the host answers the acquisition question
    // completely and carries none of it. Same-origin referrers are dropped at the
    // call site — internal navigation is not acquisition, and counting it would
    // make the top source always be ourselves.
    doubles: ["status", "duration_ms"],
    optionalDoubles: ["verify_ms", "jwks_ms", "memberships_ms"],
});
/**
 * One point per cron job the host app's dispatcher fires.
 *
 * Until now these outcomes went to `console.log` and nowhere else. Workers Logs
 * are a live tail, not a store: nothing aggregates them, and "did the 03:00 job
 * run every night this week" is unanswerable from them. That is the gap
 * `agent_runs` was filling, in a table with no retention.
 *
 * `ok` is a double rather than a blob so `avg(double1)` is the success rate
 * directly — AE has no booleans, and a `'true'`/`'false'` blob makes the
 * simplest question a case expression.
 */
export const JOBS = defineDataset({
    dataset: "easyly_jobs",
    index: "app",
    blobs: ["app", "job", "outcome", "detail"],
    doubles: ["ok", "duration_ms", "status"],
});
/** Every dataset this repo writes — what wrangler must bind, in one list. */
export const DATASETS = [REQUESTS, JOBS];

// @practice-library/telemetry — Worker telemetry that lands in Cloudflare Analytics
// Engine and never in Supabase.
//
// The first half of the answer pruned what the database already holds. This
// is the second half, and it is the more durable one: telemetry that is never
// written to Postgres needs no retention policy, no nightly job and no
// register entry. **Cloudflare expires Analytics Engine data after three
// months on its own** — the auto-cleaning is a property of the store, not a
// mechanism this repo has to keep running.
//
// WHAT MOVED AND WHAT DELIBERATELY DID NOT. The rule is whether a row is READ
// BACK TRANSACTIONALLY:
//
//   - `public.rate_limit` STAYS in Postgres. A limiter must read its own
//     counter in the same request that writes it, and AE is write-only with an
//     ingestion delay — a rate limiter on AE fails open, which is a security
//     regression dressed as a cleanup.
//   - `public.app_error` STAYS. It is a deduplicated record an operator works
//     from, one row per distinct error, and it does not grow with traffic.
//   - Per-request outcomes, latency, and cron-job results MOVE. They grow with
//     traffic, nothing reads an individual one, and they were the pollution.
//
// WHAT THIS COSTS: nothing today. The Workers Free plan includes 100,000 data
// points written per day and 10,000 read queries; Cloudflare's pricing page
// says outright that AE use is not billed at present. One point per request
// against a small fleet stays far below
// that ceiling, and the ceiling is per-day rather than cumulative — which is
// the difference from a Postgres table, where every row written is still there
// next year unless something deletes it.

export {
  defineDataset,
  byteLength,
  truncateBytes,
  MAX_BLOBS,
  MAX_DOUBLES,
  MAX_INDEX_BYTES,
  MAX_BLOB_BYTES,
  MAX_POINTS_PER_INVOCATION,
  type AnalyticsEngineLike,
  type DatasetSchema,
  type EventFor,
} from "./dataset.js";

export { sink, toDataPoint, type Sink, type WriteOutcome } from "./sink.js";

export { REQUESTS, JOBS, DATASETS } from "./schemas.js";

// The event VOCABULARY, owned here for the same reason slot order is.
// See `events.ts`: slot order was already safe by construction, but the closed
// sets that give the slots meaning were written out three times across three
// apps, and a `outcome` value that drifts corrupts a dataset just as
// permanently as a reordered slot.
export {
  outcomeOf,
  requestEvent,
  jobEvent,
  type RequestFields,
  type JobFields,
} from "./events.js";

// The acquisition dimensions. ONLY `acquisitionOf` and its types
// leave this package, and the narrowness is deliberate rather than an
// oversight: `referrerHostOf`, `countryOf`, `clientKindOf` and
// `MAX_DETAIL_BYTES` are how it is built, not what a caller needs, and an app
// reading one header itself is exactly the drift `acquisitionOf` exists to
// prevent. `check-export-adoption` flagged all four the moment they were
// exported, which is the gate working: the answer was to stop exporting them,
// not to grandfather them. The tests import them from `../src/events` directly.
export {
  acquisitionOf,
  type Acquisition,
  type AcquisitionSource,
  type ClientKind,
} from "./events.js";

export {
  selectList,
  rawQuery,
  requestSummarySql,
  jobSummarySql,
  acquisitionSummarySql,
} from "./sql.js";

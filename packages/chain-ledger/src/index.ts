import crypto from "node:crypto";

/**
 * One tamper-evident append-only chain, for every table that wants one.
 *
 * Every chained table needs the same hash, append and verify logic, differing
 * only in its domain field names. Copies of that logic drift; this is the one
 * place a chain hash is computed.
 *
 * THE ALGORITHM IS FIXED: `sha256(JSON.stringify({ prevHash, ...fields }))`.
 * A different construction (e.g. `(prevHash ?? "") + canonicalize(payload)`)
 * produces different digests, so switching would invalidate every hash
 * already stored and require a rehash migration. Changing the algorithm is
 * a separate decision with its own migration.
 */

/** What a chain's first entry points back at. */
export const GENESIS_HASH = "0".repeat(64);

/**
 * The chain hash: binds this entry's fields to the previous entry's digest, so
 * rewriting any entry breaks every hash after it.
 *
 * KEY ORDER IS PART OF THE HASH. `JSON.stringify` serializes in insertion
 * order, and `prevHash` is written first here exactly as existing chains were
 * written. A caller that reorders its field object produces a different digest and
 * its chain will read as broken -- which is why `fields` is built by one
 * function per table and used by both the append and the verify path.
 */
export function chainHash(prevHash: string, fields: Record<string, unknown>): string {
  return crypto
    .createHash("sha256")
    .update(JSON.stringify({ prevHash, ...fields }))
    .digest("hex");
}

/** The columns every chained table carries, whatever else it holds. */
export interface ChainRow {
  id: string;
  /** The scope column is named by the caller (`scopeColumn`), so rows carry it under that name. */
  [column: string]: unknown;
  prev_hash: string;
  this_hash: string;
  created_at: string;
}

/** Minimal shape of the database client this needs, so tests need no network. */
export interface ChainDb {
  from(table: string): any;
}

export interface AppendInput {
  db: ChainDb;
  table: string;
  /** Name of the column that holds the scope id. Required: the package types no default. */
  scopeColumn: string;
  tenantId: string;
  /**
   * The hashed field set for this entry, given the timestamp it will be
   * stamped with. Same function, same key order, as `fieldsFromRow`.
   */
  fields: (createdAt: string) => Record<string, unknown>;
  /** Row columns to insert, excluding prev_hash / this_hash / created_at. */
  columns: Record<string, unknown>;
  /** Injectable clock; defaults to now. Keeps append deterministic in tests. */
  now?: () => string;
}

/** SQL database unique-violation. The chain's whole concurrency story rests on it. */
const UNIQUE_VIOLATION = "23505";

/** How many times an append re-reads the head and retries after losing a race. */
export const APPEND_RETRIES = 3;

/**
 * Thrown when an append kept losing the race for the scope's head.
 *
 * Distinct from a generic error on purpose: this one means "someone else
 * appended, your entry was not written, and retrying is reasonable" -- never
 * "the chain is broken". A caller mapping it to HTTP should use 409.
 */
export class ChainContentionError extends Error {
  readonly table: string;
  readonly tenantId: string;
  readonly attempts: number;
  constructor(table: string, tenantId: string, attempts: number) {
    super(
      `append to ${table} lost the race for scope ${tenantId}'s chain head ${attempts} times; ` +
        `no entry was written`,
    );
    this.name = "ChainContentionError";
    this.table = table;
    this.tenantId = tenantId;
    this.attempts = attempts;
  }
}

/**
 * Appends one entry, chained to the scope's current head.
 *
 * CONCURRENCY. Read-head -> hash -> insert is three round trips and cannot be
 * one transaction: the database client has no transaction API, so the only atomic unit
 * available is a single statement. Two concurrent appends for the same scope
 * therefore both read the same head and both build an entry claiming the same
 * `prev_hash`.
 *
 * What stops that becoming a FORKED chain is a database constraint, not this
 * function: `unique (<scope column>, prev_hash)`. With it, the loser's insert fails
 * 23505 and no bad row exists; this function then re-reads the head and retries,
 * so the second append lands correctly chained behind the first instead of
 * beside it. Without it, both rows insert and `verifyChain` reports
 * `chainIntact: false` -- a tamper-evidence mechanism whose failure mode is a
 * FALSE ACCUSATION.
 *
 * Any other unique constraint that makes two heads impossible (e.g.
 * `unique (<scope column>, seq)`) works the same way. An advisory lock per
 * scope id would also work, but a constraint is cheaper and needs no lock
 * discipline at the call sites.
 *
 * Retrying is bounded (`APPEND_RETRIES`) and gives up with `ChainContentionError`
 * rather than looping: a persistent 23505 means something other than a race.
 */
export async function appendChainEntry<TRow extends ChainRow>({
  db,
  table,
  scopeColumn,
  tenantId,
  fields,
  columns,
  now = () => new Date().toISOString(),
}: AppendInput): Promise<TRow> {
  for (let attempt = 1; attempt <= APPEND_RETRIES; attempt += 1) {
    const { data: last, error: lastError } = await db
      .from(table)
      .select("this_hash")
      .eq(scopeColumn, tenantId)
      .order("created_at", { ascending: false })
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (lastError) throw lastError;

    const prevHash = (last?.this_hash as string | undefined) ?? GENESIS_HASH;
    const createdAt = now();
    const thisHash = chainHash(prevHash, fields(createdAt));

    const { data, error } = await db
      .from(table)
      .insert({ ...columns, prev_hash: prevHash, this_hash: thisHash, created_at: createdAt })
      .select()
      .single();

    if (!error) return data as TRow;
    // Only a lost race is retryable. Anything else is the caller's problem.
    if (error.code !== UNIQUE_VIOLATION) throw error;
  }
  throw new ChainContentionError(table, tenantId, APPEND_RETRIES);
}

export interface VerifyChainResult<TRow extends ChainRow> {
  chainIntact: boolean;
  entryCount: number;
  brokenAtId: string | null;
  entries: TRow[];
}

export interface VerifyInput<TRow extends ChainRow> {
  db: ChainDb;
  table: string;
  /** Name of the column that holds the scope id. Required: the package types no default. */
  scopeColumn: string;
  tenantId: string;
  /**
   * The hashed field set for a stored row. Receives the row with `created_at`
   * ALREADY normalized (see below), so a caller cannot forget to do it.
   */
  fieldsFromRow: (row: TRow) => Record<string, unknown>;
}

/**
 * Walks the scope's chain and reports the first entry that does not verify.
 *
 * The normalization on `created_at` is the detail that is easy to miss:
 * SQL database/PostgREST round-trips timestamptz as "...+00:00", while the hash was
 * computed at append time over `Date#toISOString()`'s "...Z". Same instant,
 * different string, different digest -- without normalizing, every read-back
 * falsely reports the chain broken. It happens once, here, before the caller's
 * mapper ever sees the row.
 */
export async function verifyChain<TRow extends ChainRow>({
  db,
  table,
  scopeColumn,
  tenantId,
  fieldsFromRow,
}: VerifyInput<TRow>): Promise<VerifyChainResult<TRow>> {
  const { data, error } = await db
    .from(table)
    .select("*")
    .eq(scopeColumn, tenantId)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });
  if (error) throw error;

  const entries = (data ?? []) as TRow[];
  let expectedPrev = GENESIS_HASH;
  let brokenAtId: string | null = null;

  for (const entry of entries) {
    const normalized = { ...entry, created_at: new Date(entry.created_at).toISOString() };
    const recomputed = chainHash(expectedPrev, fieldsFromRow(normalized));
    if (entry.prev_hash !== expectedPrev || entry.this_hash !== recomputed) {
      brokenAtId = entry.id;
      break;
    }
    expectedPrev = entry.this_hash;
  }

  return { chainIntact: brokenAtId === null, entryCount: entries.length, brokenAtId, entries };
}

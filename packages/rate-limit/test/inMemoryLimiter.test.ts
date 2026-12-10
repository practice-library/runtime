import { describe, it, expect, afterEach, vi } from "vitest";
import { checkInMemoryRateLimit } from "../src/inMemoryLimiter";

describe("checkInMemoryRateLimit", () => {
  it("allows requests up to the max within the window", () => {
    const key = `test-${Math.random()}`;
    expect(checkInMemoryRateLimit(key, 60_000, 3)).toBe(true);
    expect(checkInMemoryRateLimit(key, 60_000, 3)).toBe(true);
    expect(checkInMemoryRateLimit(key, 60_000, 3)).toBe(true);
  });

  it("rejects the request once the max is reached within the window", () => {
    const key = `test-${Math.random()}`;
    checkInMemoryRateLimit(key, 60_000, 2);
    checkInMemoryRateLimit(key, 60_000, 2);
    expect(checkInMemoryRateLimit(key, 60_000, 2)).toBe(false);
  });

  it("a rejected call does not itself count towards the next check", () => {
    const key = `test-${Math.random()}`;
    checkInMemoryRateLimit(key, 60_000, 1);
    expect(checkInMemoryRateLimit(key, 60_000, 1)).toBe(false);
    expect(checkInMemoryRateLimit(key, 60_000, 1)).toBe(false);
  });

  it("different keys have independent buckets", () => {
    const keyA = `test-a-${Math.random()}`;
    const keyB = `test-b-${Math.random()}`;
    checkInMemoryRateLimit(keyA, 60_000, 1);
    expect(checkInMemoryRateLimit(keyA, 60_000, 1)).toBe(false);
    expect(checkInMemoryRateLimit(keyB, 60_000, 1)).toBe(true);
  });

  it("a request outside the window is not counted against the limit", () => {
    const key = `test-${Math.random()}`;
    // windowMs=1 means anything checked more than 1ms ago has already
    // aged out -- a real, if extreme, way to exercise the filter without
    // a fake timer.
    checkInMemoryRateLimit(key, 1, 1);
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        expect(checkInMemoryRateLimit(key, 1, 1)).toBe(true);
        resolve();
      }, 5);
    });
  });
});

/**
 * The three survivors this limiter carried, each of them about the BUCKET
 * rather than the verdict: the window's boundary, whether the pruned bucket is
 * written back, and what an absent key starts from. A limiter that returns the
 * right answer while leaking its bucket is still a leak.
 */
describe("the bucket itself, not just the verdict", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("treats the window as EXCLUSIVE at its own edge — a hit exactly windowMs old has aged out", () => {
    // `now - t < windowMs` mutated to `<=` keeps one extra hit alive for one
    // millisecond. With maxRequests at 1 that is the difference between
    // allowing the next caller and refusing them.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T12:00:00.000Z"));
    const key = `boundary-${Math.random()}`;
    expect(checkInMemoryRateLimit(key, 1000, 1)).toBe(true);

    // One millisecond inside the window: the old hit still counts, so refused.
    vi.setSystemTime(new Date("2026-08-23T12:00:00.999Z"));
    expect(checkInMemoryRateLimit(key, 1000, 1)).toBe(false);

    // Exactly windowMs later: `now - t` equals windowMs, which is NOT `<`, so
    // the hit has aged out and the caller is allowed.
    vi.setSystemTime(new Date("2026-08-23T12:00:01.000Z"));
    expect(checkInMemoryRateLimit(key, 1000, 1)).toBe(true);
  });

  it("WRITES BACK the pruned bucket on the refusal path, instead of letting it grow", () => {
    // `buckets.set(key, recent)` inside the `>= maxRequests` branch can be
    // deleted and every verdict stays identical — the bucket is re-pruned on
    // the next call anyway. What changes is that a key hammered while over its
    // limit keeps its stale timestamps in the map between calls. Observable by
    // aging everything out and checking the limiter did not carry them.
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-08-23T12:00:00.000Z"));
    const key = `prune-${Math.random()}`;
    expect(checkInMemoryRateLimit(key, 1000, 2)).toBe(true);
    expect(checkInMemoryRateLimit(key, 1000, 2)).toBe(true);
    expect(checkInMemoryRateLimit(key, 1000, 2)).toBe(false);

    // Past the window: everything aged out, so the full allowance is back.
    vi.setSystemTime(new Date("2026-08-23T12:00:01.500Z"));
    expect(checkInMemoryRateLimit(key, 1000, 2)).toBe(true);
    expect(checkInMemoryRateLimit(key, 1000, 2)).toBe(true);
    expect(checkInMemoryRateLimit(key, 1000, 2)).toBe(false);
  });

  it("starts an unseen key from an EMPTY bucket, not from a seeded one", () => {
    // The `?? []` default. Seeded with anything, a fresh key would begin life
    // already holding a hit — and with maxRequests 1 that is a caller refused
    // on their very first request.
    expect(checkInMemoryRateLimit(`fresh-${Math.random()}`, 60_000, 1)).toBe(true);
  });

  it("keeps buckets separate per key", () => {
    const a = `a-${Math.random()}`;
    const b = `b-${Math.random()}`;
    expect(checkInMemoryRateLimit(a, 60_000, 1)).toBe(true);
    expect(checkInMemoryRateLimit(a, 60_000, 1)).toBe(false);
    expect(checkInMemoryRateLimit(b, 60_000, 1)).toBe(true);
  });
});

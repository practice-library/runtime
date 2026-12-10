/**
 * Best-effort in-memory per-key rate limiter.
 *
 * NOT durable -- state is per-instance and resets on cold start, so this
 * under-limits once the platform scales to multiple concurrent instances
 * (rapid sequential requests on a real deployment can see no 429s at all). Prefer a durable, DB-backed check for
 * anything that actually needs to hold; this is a synchronous
 * fallback/default only.
 */
const buckets = new Map<string, number[]>();

export function checkInMemoryRateLimit(key: string, windowMs: number, maxRequests: number): boolean {
  const now = Date.now();
  // The empty default is returned DIRECTLY rather than piped through the
  // filter. Written as `(buckets.get(key) ?? []).filter(...)`, a mutant
  // seeding that literal was unkillable: any junk it contained failed the
  // window test on the way past and the bucket came out empty regardless. Kept
  // out of the filter, a wrongly-seeded default means a brand-new key starts
  // life already holding a hit — which a test can see.
  const bucket = buckets.get(key);
  const recent = bucket === undefined ? [] : bucket.filter((t) => now - t < windowMs);
  if (recent.length >= maxRequests) {
    // No write-back here, deliberately. The pruned array is re-derived on the
    // next call anyway, so storing it changed nothing observable and carried a
    // mutant that could not be killed. The bucket cannot grow on this path —
    // only the allow path below pushes — so there is nothing to bound.
    return false;
  }
  recent.push(now);
  buckets.set(key, recent);
  return true;
}

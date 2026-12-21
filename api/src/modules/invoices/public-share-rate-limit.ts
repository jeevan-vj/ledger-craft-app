import type { Context } from 'hono';
import { createErrorEnvelope } from '@ledgercraft/contracts';
import type { AppEnv } from '../../types';
import { hashIdempotencyPayload } from './idempotency';

/** Public share reads and attachment downloads allowed per client per window. */
export const PUBLIC_SHARE_RATE_LIMIT = 60;
export const PUBLIC_SHARE_RATE_WINDOW_MS = 60_000;
const MAX_TRACKED_BUCKETS = 10_000;

type Bucket = { windowStartedAt: number; count: number };
export type PublicShareRateDecision = { allowed: true } | { allowed: false; retryAfterSeconds: number };

/**
 * Fixed-window limiter in Worker/process memory, mirroring the bucket shape of
 * `stripe.rate-limits.ts` without a table (so no migration). Each isolate keeps
 * its own buckets, which bounds enumeration of share tokens per instance. Keys
 * are SHA-256 hashes, so no IP address or share token is held in memory.
 */
const buckets = new Map<string, Bucket>();

function prune(nowMs: number, windowMs: number) {
  for (const [key, bucket] of buckets) {
    if (bucket.windowStartedAt + windowMs <= nowMs) buckets.delete(key);
  }
  // Under a flood of distinct clients, drop the oldest buckets first.
  while (buckets.size >= MAX_TRACKED_BUCKETS) {
    const oldest = buckets.keys().next().value;
    if (oldest === undefined) break;
    buckets.delete(oldest);
  }
}

export function consumePublicShareRateLimit(
  scope: string, identity: string, limit = PUBLIC_SHARE_RATE_LIMIT, windowMs = PUBLIC_SHARE_RATE_WINDOW_MS, now = new Date(),
): PublicShareRateDecision {
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isSafeInteger(windowMs) || windowMs < 1) {
    throw new Error('Invalid public share limit configuration');
  }
  const nowMs = now.getTime();
  const key = hashIdempotencyPayload([scope, identity]);
  let bucket = buckets.get(key);
  if (!bucket || bucket.windowStartedAt + windowMs <= nowMs) {
    if (!bucket && buckets.size >= MAX_TRACKED_BUCKETS) prune(nowMs, windowMs);
    bucket = { windowStartedAt: nowMs, count: 0 };
    buckets.set(key, bucket);
  }
  bucket.count += 1;
  if (bucket.count <= limit) return { allowed: true };
  return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((bucket.windowStartedAt + windowMs - nowMs) / 1000)) };
}

/** Test helper: forget every bucket. */
export function resetPublicShareRateLimits(): void {
  buckets.clear();
}

/** Cloudflare sets CF-Connecting-IP; local Node sits behind a proxy that sets X-Forwarded-For. */
export function publicClientIdentity(c: Context<AppEnv>): string {
  const cloudflare = c.req.header('CF-Connecting-IP')?.trim();
  if (cloudflare) return cloudflare;
  const forwarded = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim();
  return forwarded || 'unknown-client';
}

/** Returns a 429 response when the client is over the limit, otherwise null. */
export function limitPublicShareRequest(c: Context<AppEnv>, scope: 'public-invoice' | 'public-invoice-attachment'): Response | null {
  const decision = consumePublicShareRateLimit(scope, publicClientIdentity(c));
  if (decision.allowed) return null;
  const requestId = c.get('requestId') ?? 'req_unknown';
  return c.json(
    createErrorEnvelope('PUBLIC_SHARE_RATE_LIMITED', 'Too many requests for shared invoices. Wait a minute and try again.', requestId),
    429,
    { 'Retry-After': String(decision.retryAfterSeconds) },
  );
}

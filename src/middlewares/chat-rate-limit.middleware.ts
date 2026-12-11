import { NextFunction, Request, Response } from "express";
import { AppError, errors } from "../constants/errors";

export const CHAT_RATE_LIMIT_WINDOW_MS = 60_000;
export const CHAT_RATE_LIMIT_MAX_REQUESTS = 10;
export const CHAT_RATE_LIMIT_MAX_TRACKED_BUCKETS = 5_000;

export interface ChatRateLimiterOptions {
    windowMs?: number;
    maxRequests?: number;
    maxTrackedBuckets?: number;
    now?: () => number;
}

function resolveClientIp(req: Request): string {
    return req.ip || req.socket.remoteAddress || "unknown";
}

function resolveSessionId(req: Request): string | null {
    const body = req.body as unknown;
    if (typeof body !== "object" || body === null || !("session_id" in body)) {
        return null;
    }

    const raw = (body as { session_id?: unknown }).session_id;
    if (typeof raw !== "string") {
        return null;
    }

    const trimmed = raw.trim().toLowerCase();
    return trimmed.length > 0 ? trimmed : null;
}

function pruneOldTimestamps(timestamps: number[], cutoff: number): number[] {
    let firstValidIndex = 0;
    while (firstValidIndex < timestamps.length && timestamps[firstValidIndex] <= cutoff) {
        firstValidIndex += 1;
    }
    return firstValidIndex === 0 ? timestamps : timestamps.slice(firstValidIndex);
}

export interface SlidingWindowDecision {
    allowed: boolean;
    retryAfterMs: number;
    remaining: number;
}

export interface SlidingWindowLimiter {
    readonly maxRequests: number;
    /** Catat satu permintaan untuk semua kunci; ditolak jika salah satu kunci sudah penuh. */
    consume(keys: string[]): SlidingWindowDecision;
}

/**
 * Penghitung sliding-window in-memory yang dipakai bersama oleh web chat dan bot Telegram.
 * Jumlah kunci yang dilacak dibatasi agar kunci palsu tidak bisa membuat Map tumbuh tanpa batas.
 */
export function createSlidingWindowLimiter(
    options: ChatRateLimiterOptions = {},
): SlidingWindowLimiter {
    const windowMs = options.windowMs ?? CHAT_RATE_LIMIT_WINDOW_MS;
    const maxRequests = options.maxRequests ?? CHAT_RATE_LIMIT_MAX_REQUESTS;
    const maxTrackedBuckets = options.maxTrackedBuckets ?? CHAT_RATE_LIMIT_MAX_TRACKED_BUCKETS;
    const nowFn = options.now ?? (() => Date.now());
    const buckets = new Map<string, number[]>();

    function enforceBucketCap(cutoff: number, requestKeys: string[]): void {
        const countIncoming = () => requestKeys.filter((key) => !buckets.has(key)).length;
        if (buckets.size + countIncoming() <= maxTrackedBuckets) {
            return;
        }

        for (const [key, timestamps] of buckets) {
            const active = pruneOldTimestamps(timestamps, cutoff);
            if (active.length === 0) {
                buckets.delete(key);
            } else {
                buckets.set(key, active);
            }
        }

        const incoming = countIncoming();
        for (const key of buckets.keys()) {
            if (buckets.size + incoming <= maxTrackedBuckets) {
                break;
            }
            if (!requestKeys.includes(key)) {
                buckets.delete(key);
            }
        }
    }

    function consume(keys: string[]): SlidingWindowDecision {
        const now = nowFn();
        const cutoff = now - windowMs;
        enforceBucketCap(cutoff, keys);

        const activeByKey = new Map<string, number[]>();
        let retryAfterMs = 0;

        for (const key of keys) {
            const existing = buckets.get(key) ?? [];
            const active = pruneOldTimestamps(existing, cutoff);
            activeByKey.set(key, active);

            if (active.length >= maxRequests) {
                const oldest = active[0] ?? now;
                retryAfterMs = Math.max(retryAfterMs, oldest + windowMs - now);
            }
        }

        if (retryAfterMs > 0) {
            return { allowed: false, retryAfterMs, remaining: 0 };
        }

        let minRemaining = maxRequests;
        for (const [key, active] of activeByKey) {
            const updated = [...active, now];
            buckets.delete(key);
            buckets.set(key, updated);
            minRemaining = Math.min(minRemaining, Math.max(0, maxRequests - updated.length));
        }

        return { allowed: true, retryAfterMs: 0, remaining: minRemaining };
    }

    return { maxRequests, consume };
}

/**
 * Rate limiter sliding-window in-memory sesuai API contract:
 * maksimal 10 pesan/menit per IP dan per session_id.
 */
export function createChatRateLimiter(options: ChatRateLimiterOptions = {}) {
    const limiter = createSlidingWindowLimiter(options);

    return function chatRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
        const keys = [`ip:${resolveClientIp(req)}`];
        const sessionId = resolveSessionId(req);
        if (sessionId) {
            keys.push(`session:${sessionId}`);
        }

        const decision = limiter.consume(keys);
        res.setHeader("X-RateLimit-Limit", String(limiter.maxRequests));
        res.setHeader("X-RateLimit-Remaining", String(decision.remaining));

        if (!decision.allowed) {
            const retryAfterSeconds = Math.max(1, Math.ceil(decision.retryAfterMs / 1000));
            res.setHeader("Retry-After", String(retryAfterSeconds));
            return next(new AppError(errors.RATE_LIMIT_EXCEEDED));
        }

        return next();
    };
}

export const chatRateLimiter = createChatRateLimiter();

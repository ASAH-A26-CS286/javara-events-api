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

/**
 * Rate limiter sliding-window in-memory sesuai API contract:
 * maksimal 10 pesan/menit per IP dan per session_id.
 */
export function createChatRateLimiter(options: ChatRateLimiterOptions = {}) {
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

    return function chatRateLimitMiddleware(req: Request, res: Response, next: NextFunction): void {
        const now = nowFn();
        const cutoff = now - windowMs;

        const keys = [`ip:${resolveClientIp(req)}`];
        const sessionId = resolveSessionId(req);
        if (sessionId) {
            keys.push(`session:${sessionId}`);
        }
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
            const retryAfterSeconds = Math.max(1, Math.ceil(retryAfterMs / 1000));
            res.setHeader("Retry-After", String(retryAfterSeconds));
            res.setHeader("X-RateLimit-Limit", String(maxRequests));
            res.setHeader("X-RateLimit-Remaining", "0");
            return next(new AppError(errors.RATE_LIMIT_EXCEEDED));
        }

        let minRemaining = maxRequests;
        for (const [key, active] of activeByKey) {
            const updated = [...active, now];
            buckets.delete(key);
            buckets.set(key, updated);
            minRemaining = Math.min(minRemaining, Math.max(0, maxRequests - updated.length));
        }

        res.setHeader("X-RateLimit-Limit", String(maxRequests));
        res.setHeader("X-RateLimit-Remaining", String(minRemaining));
        return next();
    };
}

export const chatRateLimiter = createChatRateLimiter();

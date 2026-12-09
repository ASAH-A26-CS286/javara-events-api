import crypto from "node:crypto";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Request, Response } from "express";
import { ChatChannel, EventStatus, LocationType } from "../src/constants/enums";
import { AppError, ErrorCode } from "../src/constants/errors";
import { validate } from "../src/lib/validate";
import { createChatRateLimiter } from "../src/middlewares/chat-rate-limit.middleware";
import {
    type AiChatRequest,
    type AiChatResponse,
    type ChatLogCreateInput,
    requestAiChat,
    sendWebChat,
} from "../src/services/chat.service";
import { webChatSchema } from "../src/validators/chat.validator";

const SAMPLE_UUID = "3f2b8c1e-7a4d-4e2b-9c11-5d0e6f7a8b9c";
const SAMPLE_UUID_2 = "9c115d0e-6f7a-4b9c-8e2b-3f2b8c1e7a4d";

function createMockReqRes(
    ip: string,
    body: Record<string, unknown>,
    requestHeaders: Record<string, string> = {},
) {
    const headers: Record<string, string> = {};
    const req = {
        ip,
        headers: requestHeaders,
        socket: { remoteAddress: ip },
        body,
    } as unknown as Request;

    const res = {
        setHeader(name: string, value: string) {
            headers[name] = value;
        },
    } as unknown as Response;

    return { req, res, headers };
}

void describe("webChatSchema validator", async () => {
    await it("accepts valid message, UUID v4 session_id, and optional event_id", () => {
        const parsed = validate(webChatSchema, {
            message: "  Kapan workshop fermentasi berikutnya?  ",
            session_id: SAMPLE_UUID,
            event_id: "evt_001",
        });

        assert.equal(parsed.message, "Kapan workshop fermentasi berikutnya?");
        assert.equal(parsed.session_id, SAMPLE_UUID);
        assert.equal(parsed.event_id, "evt_001");
    });

    await it("rejects empty message and message longer than 500 characters", () => {
        assert.throws(
            () => validate(webChatSchema, { message: "   ", session_id: SAMPLE_UUID }),
            (err: unknown) => err instanceof AppError && err.code === ErrorCode.VALIDATION_ERROR,
        );

        assert.throws(
            () =>
                validate(webChatSchema, {
                    message: "a".repeat(501),
                    session_id: SAMPLE_UUID,
                }),
            (err: unknown) => err instanceof AppError && err.code === ErrorCode.VALIDATION_ERROR,
        );
    });

    await it("rejects non-UUID-v4 session_id", () => {
        assert.throws(
            () => validate(webChatSchema, { message: "Halo", session_id: "not-a-uuid" }),
            (err: unknown) => err instanceof AppError && err.code === ErrorCode.VALIDATION_ERROR,
        );
    });
});

void describe("createChatRateLimiter middleware", async () => {
    await it("enforces 10 requests per minute per IP and per session_id and resets after window", () => {
        let nowMs = 1_000_000;
        const limiter = createChatRateLimiter({
            windowMs: 60_000,
            maxRequests: 10,
            now: () => nowMs,
        });

        const invoke = (ip: string, sessionId: string) => {
            const { req, res, headers } = createMockReqRes(ip, { session_id: sessionId });
            let capturedErr: unknown;
            limiter(req, res, (err?: unknown) => {
                capturedErr = err;
            });
            return { err: capturedErr, headers };
        };

        // 10 requests from same IP + same session succeed
        for (let i = 0; i < 10; i += 1) {
            const { err, headers } = invoke("203.0.113.10", SAMPLE_UUID);
            assert.equal(err, undefined);
            assert.equal(headers["X-RateLimit-Remaining"], String(9 - i));
        }

        // 11th request from same IP with a different session_id is still blocked by IP limit
        const blockedByIp = invoke("203.0.113.10", SAMPLE_UUID_2);
        assert.ok(blockedByIp.err instanceof AppError);
        assert.equal(blockedByIp.err.code, ErrorCode.RATE_LIMIT_EXCEEDED);
        assert.equal(blockedByIp.err.statusCode, 429);
        assert.ok(Number(blockedByIp.headers["Retry-After"]) >= 1);

        // 11th request from a different IP with the same session_id is blocked by session limit
        const blockedBySession = invoke("203.0.113.11", SAMPLE_UUID);
        assert.ok(blockedBySession.err instanceof AppError);
        assert.equal(blockedBySession.err.code, ErrorCode.RATE_LIMIT_EXCEEDED);

        // After 60 seconds window passes, requests succeed again
        nowMs += 60_001;
        const afterReset = invoke("203.0.113.10", SAMPLE_UUID);
        assert.equal(afterReset.err, undefined);
        assert.equal(afterReset.headers["X-RateLimit-Remaining"], "9");
    });

    await it("ignores client-supplied X-Forwarded-For and keys the IP limit on req.ip", () => {
        const limiter = createChatRateLimiter({ windowMs: 60_000, maxRequests: 10 });

        const invoke = (spoofedIp: string, sessionId: string) => {
            const { req, res } = createMockReqRes(
                "198.51.100.7",
                { session_id: sessionId },
                { "x-forwarded-for": `${spoofedIp}, 198.51.100.7` },
            );
            let capturedErr: unknown;
            limiter(req, res, (err?: unknown) => {
                capturedErr = err;
            });
            return capturedErr;
        };

        // Rotating both the spoofed X-Forwarded-For value and session_id must not bypass the IP limit.
        for (let i = 0; i < 10; i += 1) {
            assert.equal(invoke(`10.0.0.${i}`, crypto.randomUUID()), undefined);
        }

        const blocked = invoke("10.0.0.250", crypto.randomUUID());
        assert.ok(blocked instanceof AppError);
        assert.equal(blocked.code, ErrorCode.RATE_LIMIT_EXCEEDED);
    });

    await it("caps tracked buckets by evicting least recently used keys, never the current client's", () => {
        const limiter = createChatRateLimiter({
            windowMs: 60_000,
            maxRequests: 2,
            maxTrackedBuckets: 3,
        });

        const invoke = (ip: string, body: Record<string, unknown> = {}) => {
            const { req, res } = createMockReqRes(ip, body);
            let capturedErr: unknown;
            limiter(req, res, (err?: unknown) => {
                capturedErr = err;
            });
            return capturedErr;
        };

        // Fill the map to its cap with three active IP buckets: [B, C, D].
        assert.equal(invoke("203.0.113.2"), undefined);
        assert.equal(invoke("203.0.113.3"), undefined);
        assert.equal(invoke("203.0.113.4"), undefined);

        // B adds a new session key while the map is full: C (least recently used) is evicted, B is kept.
        assert.equal(invoke("203.0.113.2", { session_id: SAMPLE_UUID }), undefined);

        // B's count survived the eviction (2 of 2 used), so B is now blocked.
        const blockedB = invoke("203.0.113.2");
        assert.ok(blockedB instanceof AppError);
        assert.equal(blockedB.code, ErrorCode.RATE_LIMIT_EXCEEDED);

        // C was evicted, so its earlier request no longer counts: proof the map stayed bounded.
        assert.equal(invoke("203.0.113.3"), undefined);
        assert.equal(invoke("203.0.113.3"), undefined);
        assert.ok(invoke("203.0.113.3") instanceof AppError);
    });
});

void describe("requestAiChat error mapping (api-contract §5.2)", async () => {
    const samplePayload: AiChatRequest = {
        message: "Halo",
        channel: ChatChannel.web,
        session_id: `web_${SAMPLE_UUID}`,
        telegram_chat_id: null,
        event_context: {
            current_event: null,
            registered_events: [],
            upcoming_events: [],
        },
    };

    await it("maps AI 401 and 422 to 502 AI_SERVICE_ERROR without forwarding 401", async () => {
        for (const status of [401, 422, 500]) {
            const fakeFetch: typeof fetch = async () =>
                new Response(
                    JSON.stringify({
                        success: false,
                        error: { code: "UNAUTHORIZED", message: "invalid key" },
                    }),
                    { status, headers: { "Content-Type": "application/json" } },
                );

            await assert.rejects(
                () =>
                    requestAiChat(samplePayload, {
                        aiServiceUrl: "http://ai.local",
                        aiInternalApiKey: "secret",
                        fetchImpl: fakeFetch,
                    }),
                (err: unknown) =>
                    err instanceof AppError &&
                    err.statusCode === 502 &&
                    err.code === ErrorCode.AI_SERVICE_ERROR,
            );
        }
    });

    await it("maps AI 503 MODEL_NOT_READY and network errors to 503 AI_SERVICE_UNAVAILABLE", async () => {
        const fake503: typeof fetch = async () =>
            new Response(
                JSON.stringify({
                    success: false,
                    error: { code: "MODEL_NOT_READY", message: "loading" },
                }),
                { status: 503, headers: { "Content-Type": "application/json" } },
            );

        await assert.rejects(
            () =>
                requestAiChat(samplePayload, {
                    aiServiceUrl: "http://ai.local",
                    fetchImpl: fake503,
                }),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 503 &&
                err.code === ErrorCode.AI_SERVICE_UNAVAILABLE,
        );

        const fakeNetworkErr: typeof fetch = async () => {
            throw new TypeError("fetch failed");
        };

        await assert.rejects(
            () =>
                requestAiChat(samplePayload, {
                    aiServiceUrl: "http://ai.local",
                    fetchImpl: fakeNetworkErr,
                }),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 503 &&
                err.code === ErrorCode.AI_SERVICE_UNAVAILABLE,
        );
    });

    await it("maps AbortSignal timeout error to 504 AI_SERVICE_TIMEOUT", async () => {
        const fakeTimeout: typeof fetch = async () => {
            const err = new Error("The operation was aborted due to timeout");
            err.name = "TimeoutError";
            throw err;
        };

        await assert.rejects(
            () =>
                requestAiChat(samplePayload, {
                    aiServiceUrl: "http://ai.local",
                    fetchImpl: fakeTimeout,
                }),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 504 &&
                err.code === ErrorCode.AI_SERVICE_TIMEOUT,
        );
    });
});

void describe("sendWebChat orchestration and chat_logs persistence", async () => {
    await it("assembles event_context, calls AI /chat with web_ prefix, and logs metadata", async () => {
        const savedLogs: ChatLogCreateInput[] = [];
        let capturedPayload: AiChatRequest | null = null;

        const aiReply: AiChatResponse = {
            reply: "Workshop Fermentasi diadakan pada 5 Desember 2026 di Javara Store Kemang.",
            intent: "tanya_event",
            confidence: 0.95,
            is_confident: true,
            route: "event_context",
            model_used: "rule-based",
            fallback_used: false,
            escalate_to_admin: false,
            latency_ms: 42,
        };

        const result = await sendWebChat(
            {
                message: "Kapan workshop ini mulai?",
                session_id: SAMPLE_UUID,
                event_id: "evt_001",
            },
            {
                webBaseUrl: "https://asah-a26-cs286.web.app",
                generateRequestId: () => "req-test-123",
                findEventById: async (id) =>
                    id === "evt_001"
                        ? {
                              id: "evt_001",
                              title: "Workshop Fermentasi",
                              theme: "Kuliner",
                              scheduledAt: new Date("2026-12-05T03:00:00.000Z"),
                              locationType: LocationType.javara_store_kemang,
                              locationName: "Javara Store Kemang",
                              collaborator: "Chef Budi",
                              status: EventStatus.published,
                          }
                        : null,
                findUpcomingEvents: async () => [
                    {
                        id: "evt_001",
                        title: "Workshop Fermentasi",
                        scheduledAt: new Date("2026-12-05T03:00:00.000Z"),
                        locationName: "Javara Store Kemang",
                    },
                ],
                callAiChat: async (payload, opts) => {
                    capturedPayload = payload;
                    return { requestId: opts.requestId ?? "req-test-123", data: aiReply };
                },
                saveChatLog: async (entry) => {
                    savedLogs.push(entry);
                },
            },
        );

        assert.equal(result.requestId, "req-test-123");
        assert.deepEqual(result.data, {
            reply: aiReply.reply,
            session_id: SAMPLE_UUID,
            route: "event_context",
        });

        assert.ok(capturedPayload !== null);
        const sent = capturedPayload as AiChatRequest;
        assert.equal(sent.channel, ChatChannel.web);
        assert.equal(sent.session_id, `web_${SAMPLE_UUID}`);
        assert.equal(sent.telegram_chat_id, null);
        assert.equal(sent.event_context.current_event?.id, "evt_001");
        assert.equal(
            sent.event_context.current_event?.registration_url,
            "https://asah-a26-cs286.web.app/events/evt_001",
        );
        assert.equal(sent.event_context.registered_events.length, 0);
        assert.equal(sent.event_context.upcoming_events.length, 1);

        assert.equal(savedLogs.length, 1);
        assert.equal(savedLogs[0]?.channel, ChatChannel.web);
        assert.equal(savedLogs[0]?.sessionId, `web_${SAMPLE_UUID}`);
        assert.equal(savedLogs[0]?.eventId, "evt_001");
        assert.equal(savedLogs[0]?.intent, "tanya_event");
        assert.equal(savedLogs[0]?.route, "event_context");
        assert.equal(savedLogs[0]?.errorCode, null);
        assert.equal(savedLogs[0]?.requestId, "req-test-123");
    });

    await it("throws 404 EVENT_NOT_FOUND when event_id does not exist", async () => {
        await assert.rejects(
            () =>
                sendWebChat(
                    {
                        message: "Halo",
                        session_id: SAMPLE_UUID,
                        event_id: "evt_missing",
                    },
                    {
                        findEventById: async () => null,
                        findUpcomingEvents: async () => [],
                    },
                ),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 404 &&
                err.code === ErrorCode.NOT_FOUND,
        );
    });

    await it("logs error_code in chat_logs and rethrows mapped AppError when AI call fails", async () => {
        const savedLogs: ChatLogCreateInput[] = [];

        await assert.rejects(
            () =>
                sendWebChat(
                    {
                        message: "Produk Javara apa saja?",
                        session_id: SAMPLE_UUID,
                    },
                    {
                        generateRequestId: () => "req-fail-456",
                        findEventById: async () => null,
                        findUpcomingEvents: async () => [],
                        callAiChat: async () => {
                            throw new AppError({
                                code: ErrorCode.AI_SERVICE_TIMEOUT,
                                status: 504,
                                message: "Timeout",
                            });
                        },
                        saveChatLog: async (entry) => {
                            savedLogs.push(entry);
                        },
                    },
                ),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 504 &&
                err.code === ErrorCode.AI_SERVICE_TIMEOUT,
        );

        assert.equal(savedLogs.length, 1);
        assert.equal(savedLogs[0]?.reply, null);
        assert.equal(savedLogs[0]?.errorCode, ErrorCode.AI_SERVICE_TIMEOUT);
        assert.equal(savedLogs[0]?.requestId, "req-fail-456");
    });
});

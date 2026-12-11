import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { ChatChannel, EventStatus, LocationType, Sentiment } from "../src/constants/enums";
import { AppError, ErrorCode, errors } from "../src/constants/errors";
import { createSlidingWindowLimiter } from "../src/middlewares/chat-rate-limit.middleware";
import { verifyInternalJobKey } from "../src/middlewares/internal-job-key.middleware";
import { AiChatRequest, ChatLogCreateInput } from "../src/services/chat.service";
import {
    FEEDBACK_WINDOW_HOURS,
    FeedbackRequestCandidate,
    ReminderCandidate,
    formatEventScheduleWib,
    getWibDayRangeWithOffset,
    runFeedbackH1Job,
    runReminderH1Job,
} from "../src/services/telegram-jobs.service";
import {
    AwaitingFeedbackLinkRecord,
    TELEGRAM_AI_BUSY_REPLY,
    TELEGRAM_RATE_LIMIT_REPLY,
    TelegramUpdatePayload,
    TelegramWebhookDependencies,
    formatTelegramSenderDisplayName,
    processTelegramWebhook,
} from "../src/services/telegram.service";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-telegram-bot-jobs";

interface ApiErrorPayload {
    success: boolean;
    error?: {
        code?: string;
        message?: string;
    };
}

void describe("verifyInternalJobKey middleware helper", () => {
    void it("fails closed with 503 when INTERNAL_JOB_KEY is empty and enforces exact secret", () => {
        assert.throws(
            () => verifyInternalJobKey("any-key", ""),
            (err: unknown) => {
                assert.ok(err instanceof AppError);
                assert.equal(err.statusCode, 503);
                assert.equal(err.message, errors.INTERNAL_JOB_KEY_NOT_CONFIGURED.message);
                return true;
            },
        );

        assert.throws(
            () => verifyInternalJobKey(undefined, "job-secret-123"),
            (err: unknown) => {
                assert.ok(err instanceof AppError);
                assert.equal(err.statusCode, 401);
                assert.equal(err.message, errors.INTERNAL_JOB_KEY_MISSING.message);
                return true;
            },
        );

        assert.throws(
            () => verifyInternalJobKey("wrong-secret", "job-secret-123"),
            (err: unknown) => {
                assert.ok(err instanceof AppError);
                assert.equal(err.statusCode, 401);
                assert.equal(err.message, errors.INVALID_INTERNAL_JOB_KEY.message);
                return true;
            },
        );

        assert.doesNotThrow(() => verifyInternalJobKey("job-secret-123", "job-secret-123"));
    });
});

void describe("WIB date offset & display helpers", () => {
    void it("computes exact WIB tomorrow (H-1) and yesterday (H+1) ranges across UTC boundary", () => {
        // 2026-12-09T18:30:00Z == 2026-12-10T01:30:00+07:00 (WIB 10 Des 2026)
        const now = new Date("2026-12-09T18:30:00.000Z");

        const tomorrow = getWibDayRangeWithOffset(now, 1);
        assert.equal(tomorrow.dateWib, "2026-12-11");
        assert.equal(tomorrow.startUtc.toISOString(), "2026-12-10T17:00:00.000Z");
        assert.equal(tomorrow.endUtc.toISOString(), "2026-12-11T17:00:00.000Z");

        const yesterday = getWibDayRangeWithOffset(now, -1);
        assert.equal(yesterday.dateWib, "2026-12-09");
        assert.equal(yesterday.startUtc.toISOString(), "2026-12-08T17:00:00.000Z");
        assert.equal(yesterday.endUtc.toISOString(), "2026-12-09T17:00:00.000Z");

        assert.equal(
            formatEventScheduleWib(new Date("2026-12-10T02:30:00.000Z")),
            "10 Desember 2026, 09:30 WIB",
        );
    });

    void it("formats sender display name cleanly for admin escalation", () => {
        assert.equal(
            formatTelegramSenderDisplayName(
                { first_name: "Budi", last_name: "Santoso", username: "@budis" },
                "999",
            ),
            "Budi Santoso (@budis)",
        );
        assert.equal(formatTelegramSenderDisplayName(undefined, "999"), "Peserta (chat_id: 999)");
    });
});

void describe("Telegram webhook chatbot & admin escalation (WBS 4.7.5 & 4.7.6)", () => {
    void it("forwards free-text messages to AI /chat with registered_events and saves channel=telegram chat_log (TC-CHAT-05)", async () => {
        let capturedPayload: AiChatRequest | null = null;
        const sentMessages: Array<{ chatId: string; text: string }> = [];
        const savedLogs: ChatLogCreateInput[] = [];

        const result = await processTelegramWebhook(
            {
                update_id: 101,
                message: {
                    message_id: 1,
                    from: { id: 555, first_name: "Siti", username: "siti_javara" },
                    chat: { id: 555, type: "private" },
                    text: "Acara workshop besok jam berapa ya?",
                },
            },
            {
                now: () => new Date("2026-12-09T03:00:00.000Z"),
                generateRequestId: () => "req-tg-chat-1",
                webBaseUrl: "https://asah-a26-cs286.web.app",
                findAwaitingFeedbackLinks: async () => [],
                findRegisteredEventsByChatId: async () => [
                    {
                        id: "evt-1",
                        title: "Workshop Fermentasi",
                        theme: "workshop_tasting",
                        scheduledAt: new Date("2026-12-10T03:00:00.000Z"),
                        locationType: LocationType.javara_store_kemang,
                        locationName: "Javara Store Kemang",
                        collaborator: null,
                        status: EventStatus.published,
                    },
                ],
                findUpcomingEvents: async () => [
                    {
                        id: "evt-2",
                        title: "Kelas Rempah",
                        scheduledAt: new Date("2026-12-15T03:00:00.000Z"),
                        locationName: "Javara Store Kemang",
                    },
                ],
                callAiChat: async (payload) => {
                    capturedPayload = payload;
                    return {
                        requestId: "req-tg-chat-1",
                        data: {
                            reply: "Workshop Fermentasi dimulai pukul 10:00 WIB di Javara Store Kemang.",
                            intent: "tanya_event",
                            confidence: 0.93,
                            is_confident: true,
                            route: "event_context",
                            model_used: "tfidf-logreg-v1",
                            fallback_used: false,
                            escalate_to_admin: false,
                            latency_ms: 42,
                        },
                    };
                },
                sendMessage: async (chatId, text) => {
                    sentMessages.push({ chatId, text });
                    return { ok: true, status: 200, description: null, blocked: false };
                },
                saveChatLog: async (data) => {
                    savedLogs.push(data);
                },
            },
        );

        assert.deepEqual(result, {
            ignored: false,
            action: "chat_replied",
            route: "event_context",
            escalated: false,
            escalated_to_group: false,
        });
        assert.ok(capturedPayload !== null);
        const aiReq = capturedPayload as AiChatRequest;
        assert.equal(aiReq.channel, ChatChannel.telegram);
        assert.equal(aiReq.session_id, "tg_555");
        assert.equal(aiReq.telegram_chat_id, 555);
        assert.equal(aiReq.event_context.registered_events.length, 1);
        assert.equal(
            aiReq.event_context.registered_events[0]?.registration_url,
            "https://asah-a26-cs286.web.app/events/evt-1",
        );
        assert.equal(sentMessages.length, 1);
        assert.equal(sentMessages[0]?.chatId, "555");
        assert.equal(savedLogs.length, 1);
        assert.equal(savedLogs[0]?.channel, ChatChannel.telegram);
        assert.equal(savedLogs[0]?.intent, "tanya_event");
        assert.equal(savedLogs[0]?.errorCode, null);
    });

    void it("forwards message + display name to admin group when escalate_to_admin=true (TC-CHAT-06)", async () => {
        const sentMessages: Array<{ chatId: string; text: string }> = [];

        const result = await processTelegramWebhook(
            {
                update_id: 102,
                message: {
                    message_id: 2,
                    from: { id: 777, first_name: "Andi", last_name: "Pratama", username: "andi_p" },
                    chat: { id: 777, type: "private" },
                    text: "saya mau bicara dengan admin",
                },
            },
            {
                adminGroupChatId: "-100999888",
                findAwaitingFeedbackLinks: async () => [],
                findRegisteredEventsByChatId: async () => [],
                findUpcomingEvents: async () => [],
                callAiChat: async () => ({
                    requestId: "req-esc-1",
                    data: {
                        reply: "Pesan Anda sudah diteruskan ke tim admin Javara. Mohon tunggu balasan ya.",
                        intent: "hubungi_admin",
                        confidence: 0.98,
                        is_confident: true,
                        route: "escalate",
                        model_used: "tfidf-logreg-v1",
                        fallback_used: false,
                        escalate_to_admin: true,
                        latency_ms: 19,
                    },
                }),
                sendMessage: async (chatId, text) => {
                    sentMessages.push({ chatId, text });
                    return { ok: true, status: 200, description: null, blocked: false };
                },
                saveChatLog: async () => {},
            },
        );

        assert.equal(result.action, "chat_replied");
        assert.equal(result.escalated, true);
        assert.equal(result.escalated_to_group, true);
        assert.equal(sentMessages.length, 2);
        assert.equal(sentMessages[0]?.chatId, "-100999888");
        assert.match(sentMessages[0]?.text ?? "", /Andi Pratama \(@andi_p\)/);
        assert.match(sentMessages[0]?.text ?? "", /saya mau bicara dengan admin/);
        assert.equal(sentMessages[1]?.chatId, "777");
    });

    void it("sends standard busy fallback reply and logs error_code when AI /chat fails (§4.1e)", async () => {
        const sentMessages: Array<{ chatId: string; text: string }> = [];
        const savedLogs: ChatLogCreateInput[] = [];

        const result = await processTelegramWebhook(
            {
                update_id: 103,
                message: {
                    chat: { id: 888, type: "private" },
                    text: "Halo Javara",
                },
            },
            {
                findAwaitingFeedbackLinks: async () => [],
                findRegisteredEventsByChatId: async () => [],
                findUpcomingEvents: async () => [],
                callAiChat: async () => {
                    throw new AppError(errors.AI_SERVICE_TIMEOUT);
                },
                sendMessage: async (chatId, text) => {
                    sentMessages.push({ chatId, text });
                    return { ok: true, status: 200, description: null, blocked: false };
                },
                saveChatLog: async (data) => {
                    savedLogs.push(data);
                },
            },
        );

        assert.deepEqual(result, {
            ignored: false,
            action: "chat_error_fallback",
            error_code: ErrorCode.AI_SERVICE_TIMEOUT,
        });
        assert.equal(sentMessages[0]?.text, TELEGRAM_AI_BUSY_REPLY);
        assert.equal(savedLogs[0]?.errorCode, ErrorCode.AI_SERVICE_TIMEOUT);
        assert.equal(savedLogs[0]?.reply, null);
    });
});

void describe("Telegram webhook abuse guards", () => {
    const okChatReply = {
        requestId: "req-guard",
        data: {
            reply: "Halo! Ada yang bisa dibantu?",
            intent: "sapaan",
            confidence: 0.9,
            is_confident: true,
            route: "faq",
            model_used: "tfidf-logreg-v1",
            fallback_used: false,
            escalate_to_admin: false,
            latency_ms: 10,
        },
    };

    function textUpdate(chat: { id: number; type?: string }, text: string): TelegramUpdatePayload {
        return { update_id: 900, message: { chat, text } };
    }

    void it("ignores group, supergroup, channel, and untyped chats without calling AI or replying", async () => {
        let aiCalls = 0;
        let dbCalls = 0;
        const sentMessages: string[] = [];
        const deps: TelegramWebhookDependencies = {
            findAwaitingFeedbackLinks: async () => {
                dbCalls += 1;
                return [];
            },
            findRegisteredEventsByChatId: async () => [],
            findUpcomingEvents: async () => [],
            callAiChat: async () => {
                aiCalls += 1;
                return okChatReply;
            },
            sendMessage: async (chatId) => {
                sentMessages.push(chatId);
                return { ok: true, status: 200, description: null, blocked: false };
            },
            saveChatLog: async () => {},
        };

        // Admin replying to an escalation message inside the admin group.
        const chats = [
            { id: -100999888, type: "supergroup" },
            { id: -4001, type: "group" },
            { id: -100777, type: "channel" },
            { id: 4242 },
        ];
        for (const chat of chats) {
            for (const text of ["Sudah saya hubungi pesertanya", "/start abc", "/stop"]) {
                const result = await processTelegramWebhook(textUpdate(chat, text), deps);
                assert.deepEqual(result, { ignored: true, reason: "non_private_chat" });
            }
        }

        assert.equal(aiCalls, 0);
        assert.equal(dbCalls, 0);
        assert.deepEqual(sentMessages, []);
    });

    void it("rate limits chatbot forwarding per chat_id and notifies once per window", async () => {
        let nowMs = Date.parse("2026-12-09T03:00:00.000Z");
        const clock = () => nowMs;
        const aiCallsByChat = new Map<string, number>();
        const sentMessages: Array<{ chatId: string; text: string }> = [];
        const savedLogs: ChatLogCreateInput[] = [];
        const deps: TelegramWebhookDependencies = {
            chatRateLimiter: createSlidingWindowLimiter({
                windowMs: 60_000,
                maxRequests: 2,
                now: clock,
            }),
            rateLimitNoticeLimiter: createSlidingWindowLimiter({
                windowMs: 60_000,
                maxRequests: 1,
                now: clock,
            }),
            findAwaitingFeedbackLinks: async () => [],
            findRegisteredEventsByChatId: async () => [],
            findUpcomingEvents: async () => [],
            callAiChat: async (payload) => {
                const key = payload.session_id;
                aiCallsByChat.set(key, (aiCallsByChat.get(key) ?? 0) + 1);
                return okChatReply;
            },
            sendMessage: async (chatId, text) => {
                sentMessages.push({ chatId, text });
                return { ok: true, status: 200, description: null, blocked: false };
            },
            saveChatLog: async (data) => {
                savedLogs.push(data);
            },
        };
        const send = (chatId: number) =>
            processTelegramWebhook(textUpdate({ id: chatId, type: "private" }, "spam"), deps);

        assert.equal((await send(111)).action, "chat_replied");
        assert.equal((await send(111)).action, "chat_replied");
        assert.deepEqual(await send(111), {
            ignored: true,
            reason: "rate_limited",
            notified: true,
        });
        assert.deepEqual(await send(111), {
            ignored: true,
            reason: "rate_limited",
            notified: false,
        });

        // Another chat keeps its own quota.
        assert.equal((await send(222)).action, "chat_replied");

        assert.equal(aiCallsByChat.get("tg_111"), 2);
        assert.equal(aiCallsByChat.get("tg_222"), 1);
        assert.equal(savedLogs.length, 3);
        const notices = sentMessages.filter((m) => m.text === TELEGRAM_RATE_LIMIT_REPLY);
        assert.deepEqual(notices, [{ chatId: "111", text: TELEGRAM_RATE_LIMIT_REPLY }]);

        // After the window passes, the chat is served again.
        nowMs += 60_001;
        assert.equal((await send(111)).action, "chat_replied");
        assert.equal(aiCallsByChat.get("tg_111"), 3);
    });
});

void describe("Telegram webhook H+1 feedback capture (WBS 4.7.9 — TC-FDB-02 & TC-FDB-04)", () => {
    void it("records feedback within 48h window, classifies sentiment, skips chatbot, then resumes chatbot on next message", async () => {
        const now = new Date("2026-12-09T04:00:00.000Z");
        let awaitingLink: AwaitingFeedbackLinkRecord | null = {
            id: "link-1",
            registrationId: "reg-1",
            feedbackExpiresAt: new Date(now.getTime() + 12 * 60 * 60 * 1000),
            registration: {
                id: "reg-1",
                eventId: "evt-1",
                userName: "Rina",
                event: { id: "evt-1", title: "Workshop Fermentasi" },
            },
        };

        let aiChatCalled = 0;
        const savedFeedbacks: Array<{
            feedbackText: string;
            sentiment: Sentiment | null;
            confidence: number | null;
        }> = [];
        const sentMessages: Array<{ chatId: string; text: string }> = [];

        const sharedDeps = {
            now: () => now,
            findAwaitingFeedbackLinks: async () => (awaitingLink ? [awaitingLink] : []),
            classifySentiment: async () => ({
                sentiment: Sentiment.positive,
                confidence: 0.95,
                modelUsed: "tfidf-logreg-sentiment-v1",
                requestId: "req-sen-1",
                errorCode: null,
            }),
            saveFeedbackAndClearAwaiting: async (args: {
                feedbackText: string;
                sentiment: Sentiment | null;
                confidence: number | null;
            }) => {
                savedFeedbacks.push({
                    feedbackText: args.feedbackText,
                    sentiment: args.sentiment,
                    confidence: args.confidence,
                });
                awaitingLink = null;
                return { id: "fb-new-1" };
            },
            findRegisteredEventsByChatId: async () => [],
            findUpcomingEvents: async () => [],
            callAiChat: async () => {
                aiChatCalled += 1;
                return {
                    requestId: "req-chat-after-fb",
                    data: {
                        reply: "Halo! Ada yang bisa saya bantu?",
                        intent: "info_javara",
                        confidence: 0.9,
                        is_confident: true,
                        route: "rag",
                        model_used: "gemma4:e2b",
                        fallback_used: false,
                        escalate_to_admin: false,
                        latency_ms: 50,
                    },
                };
            },
            sendMessage: async (chatId: string, text: string) => {
                sentMessages.push({ chatId, text });
                return { ok: true, status: 200, description: null, blocked: false };
            },
            saveChatLog: async () => {},
        };

        // Pesan 1: balasan feedback H+1 -> simpan feedback, TIDAK panggil chatbot
        const firstRes = await processTelegramWebhook(
            {
                update_id: 201,
                message: {
                    chat: { id: 321, type: "private" },
                    text: "Acaranya seru banget dan chefnya ramah!",
                },
            },
            sharedDeps,
        );

        assert.deepEqual(firstRes, {
            ignored: false,
            action: "feedback_recorded",
            feedback_id: "fb-new-1",
            event_id: "evt-1",
            sentiment: Sentiment.positive,
        });
        assert.equal(aiChatCalled, 0);
        assert.equal(savedFeedbacks.length, 1);
        assert.equal(savedFeedbacks[0]?.sentiment, Sentiment.positive);
        assert.match(sentMessages[0]?.text ?? "", /Terima kasih atas ulasan Anda/);

        // Pesan 2 (TC-FDB-04): setelah feedback tercatat, pesan berikutnya masuk chatbot biasa
        const secondRes = await processTelegramWebhook(
            {
                update_id: 202,
                message: {
                    chat: { id: 321, type: "private" },
                    text: "Ada event apa lagi minggu depan?",
                },
            },
            sharedDeps,
        );

        assert.equal(secondRes.action, "chat_replied");
        assert.equal(aiChatCalled, 1);
    });

    void it("clears expired awaitingFeedback (>48h) and routes message to normal chatbot", async () => {
        const now = new Date("2026-12-12T04:00:00.000Z");
        const clearedIds: string[] = [];
        let aiChatCalled = 0;

        const res = await processTelegramWebhook(
            {
                update_id: 203,
                message: { chat: { id: 654, type: "private" }, text: "Jam buka Javara Kemang?" },
            },
            {
                now: () => now,
                findAwaitingFeedbackLinks: async () => [
                    {
                        id: "expired-link",
                        registrationId: "reg-exp",
                        feedbackExpiresAt: new Date("2026-12-11T00:00:00.000Z"),
                        registration: {
                            id: "reg-exp",
                            eventId: "evt-old",
                            userName: "Dina",
                            event: { id: "evt-old", title: "Event Lama" },
                        },
                    },
                ],
                clearAwaitingFeedbackLinks: async (ids) => {
                    clearedIds.push(...ids);
                },
                findRegisteredEventsByChatId: async () => [],
                findUpcomingEvents: async () => [],
                callAiChat: async () => {
                    aiChatCalled += 1;
                    return {
                        requestId: "req-exp-chat",
                        data: {
                            reply: "Javara Store Kemang buka setiap hari.",
                            intent: "info_javara",
                            confidence: 0.92,
                            is_confident: true,
                            route: "rag",
                            model_used: "gemma4:e2b",
                            fallback_used: false,
                            escalate_to_admin: false,
                            latency_ms: 40,
                        },
                    };
                },
                sendMessage: async () => ({
                    ok: true,
                    status: 200,
                    description: null,
                    blocked: false,
                }),
                saveChatLog: async () => {},
            },
        );

        assert.deepEqual(clearedIds, ["expired-link"]);
        assert.equal(aiChatCalled, 1);
        assert.equal(res.action, "chat_replied");
    });
});

void describe("Internal scheduler jobs (WBS 4.7.7 & 4.7.8 — TC-REM-01..03 & TC-FDB-01)", () => {
    void it("runs reminder-h1 idempotently and continues batch when one user blocks the bot (TC-REM-01 & TC-REM-03)", async () => {
        const now = new Date("2026-12-09T02:00:00.000Z"); // 09:00 WIB 9 Des -> target 10 Des
        const reminded = new Set<string>();
        const allCandidates: ReminderCandidate[] = [
            {
                registrationId: "reg-blocked",
                userName: "Blocked User",
                chatId: "111",
                event: {
                    id: "evt-10",
                    title: "Workshop Besok",
                    scheduledAt: new Date("2026-12-10T03:00:00.000Z"),
                    locationName: "Javara Store Kemang",
                },
            },
            {
                registrationId: "reg-ok",
                userName: "Active User",
                chatId: "222",
                event: {
                    id: "evt-10",
                    title: "Workshop Besok",
                    scheduledAt: new Date("2026-12-10T03:00:00.000Z"),
                    locationName: "Javara Store Kemang",
                },
            },
        ];

        const sentChatIds: string[] = [];
        const deps = {
            now: () => now,
            findReminderCandidates: async () =>
                allCandidates.filter((c) => !reminded.has(c.registrationId)),
            sendMessage: async (chatId: string) => {
                if (chatId === "111") {
                    return {
                        ok: false,
                        status: 403,
                        description: "Forbidden: bot was blocked by the user",
                        blocked: true,
                    };
                }
                sentChatIds.push(chatId);
                return { ok: true, status: 200, description: null, blocked: false };
            },
            markReminded: async (regId: string) => {
                reminded.add(regId);
            },
        };

        const run1 = await runReminderH1Job(deps);
        assert.equal(run1.target_date_wib, "2026-12-10");
        assert.equal(run1.total_eligible, 2);
        assert.equal(run1.sent, 1);
        assert.equal(run1.failed, 1);
        assert.equal(run1.errors[0]?.blocked, true);
        assert.deepEqual(sentChatIds, ["222"]);

        // Jalankan ulang: reg-ok tidak dikirim kedua kali (idempoten)
        const run2 = await runReminderH1Job(deps);
        assert.equal(run2.sent, 0);
        assert.equal(run2.failed, 1);
        assert.deepEqual(sentChatIds, ["222"]);
    });

    void it("runs feedback-h1 idempotently and sets 48h awaitingFeedback window (TC-FDB-01)", async () => {
        const now = new Date("2026-12-10T02:00:00.000Z"); // 09:00 WIB 10 Des -> target kemarin 9 Des
        const requested = new Set<string>();
        const markedWindows: Array<{ regId: string; expiresAt: Date }> = [];

        const candidates: FeedbackRequestCandidate[] = [
            {
                registrationId: "reg-attended",
                telegramLinkId: "link-attended",
                userName: "Dewi",
                chatId: "333",
                event: {
                    id: "evt-9",
                    title: "Kelas Jamu Nusantara",
                    scheduledAt: new Date("2026-12-09T03:00:00.000Z"),
                },
            },
        ];

        const deps = {
            now: () => now,
            findFeedbackCandidates: async () =>
                candidates.filter((c) => !requested.has(c.registrationId)),
            sendMessage: async () => ({
                ok: true,
                status: 200,
                description: null,
                blocked: false,
            }),
            markFeedbackRequested: async (args: {
                registrationId: string;
                telegramLinkId: string;
                requestedAt: Date;
                expiresAt: Date;
            }) => {
                requested.add(args.registrationId);
                markedWindows.push({ regId: args.registrationId, expiresAt: args.expiresAt });
            },
        };

        const run1 = await runFeedbackH1Job(deps);
        assert.equal(run1.target_date_wib, "2026-12-09");
        assert.equal(run1.sent, 1);
        assert.equal(run1.failed, 0);
        assert.equal(
            markedWindows[0]?.expiresAt.getTime(),
            now.getTime() + FEEDBACK_WINDOW_HOURS * 60 * 60 * 1000,
        );

        // Jalankan kedua kali: tepat satu kali kirim
        const run2 = await runFeedbackH1Job(deps);
        assert.equal(run2.total_eligible, 0);
        assert.equal(run2.sent, 0);
    });
});

void describe("Internal jobs HTTP route protection and OpenAPI spec", () => {
    let server: http.Server;
    let baseUrl: string;

    before(async () => {
        const { createApp } = await import("../src/app");
        const app = createApp();
        server = http.createServer(app);
        await new Promise<void>((resolve) => {
            server.listen(0, "127.0.0.1", () => resolve());
        });
        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
    });

    after(async () => {
        await new Promise<void>((resolve, reject) => {
            server.close((err) => {
                if (err) reject(err);
                else resolve();
            });
        });
    });

    void it("rejects unauthenticated requests to internal job endpoints (401 or 503 fail-closed)", async () => {
        const paths = ["/api/v1/internal/jobs/reminder-h1", "/api/v1/internal/jobs/feedback-h1"];

        for (const path of paths) {
            const res = await fetch(`${baseUrl}${path}`, { method: "POST" });
            const body = (await res.json()) as ApiErrorPayload;
            assert.ok(
                res.status === 401 || res.status === 503,
                `POST ${path} should fail-closed without valid X-Internal-Job-Key (got ${res.status})`,
            );
            assert.equal(body.success, false);
        }
    });

    void it("exposes internal job endpoints and InternalJobKey security scheme in OpenAPI", async () => {
        const res = await fetch(`${baseUrl}/api/v1/docs/openapi.json`);
        assert.equal(res.status, 200);
        const spec = (await res.json()) as {
            components?: { securitySchemes?: Record<string, unknown> };
            paths?: Record<string, Record<string, unknown>>;
        };

        assert.ok(spec.components?.securitySchemes?.["InternalJobKey"]);
        assert.ok(spec.paths?.["/internal/jobs/reminder-h1"]?.["post"]);
        assert.ok(spec.paths?.["/internal/jobs/feedback-h1"]?.["post"]);
    });
});

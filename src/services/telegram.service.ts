import crypto from "node:crypto";
import { env } from "../config/env";
import { ChatChannel, EventStatus, LocationType, Sentiment } from "../constants/enums";
import { AppError, errors } from "../constants/errors";
import { prisma } from "../lib/prisma";
import {
    CHAT_RATE_LIMIT_WINDOW_MS,
    SlidingWindowLimiter,
    createSlidingWindowLimiter,
} from "../middlewares/chat-rate-limit.middleware";
import {
    AiChatRequest,
    AiChatResponse,
    ChatLogCreateInput,
    EventContextItem,
    RequestAiChatOptions,
    UPCOMING_EVENTS_LIMIT,
    UpcomingEventItem,
    UpcomingEventRecord,
    requestAiChat,
} from "./chat.service";
import {
    SafeSentimentClassification,
    classifyFeedbackSentimentSafe,
    normalizeSentimentText,
} from "./sentiment.service";

export const TELEGRAM_AI_BUSY_REPLY =
    "Maaf, layanan sedang sibuk. Coba lagi beberapa saat lagi ya.";
export const TELEGRAM_CHAT_MAX_MESSAGE_LENGTH = 500;
export const TELEGRAM_RATE_LIMIT_REPLY =
    "Pesan Anda terlalu banyak dalam waktu singkat. Tunggu sekitar satu menit, lalu coba lagi ya.";

const defaultTelegramChatLimiter = createSlidingWindowLimiter();
const defaultTelegramRateLimitNoticeLimiter = createSlidingWindowLimiter({
    windowMs: CHAT_RATE_LIMIT_WINDOW_MS,
    maxRequests: 1,
});
const TELEGRAM_API_TIMEOUT_MS = 10_000;

export interface TelegramUpdatePayload {
    update_id: number;
    message?: {
        message_id?: number;
        from?: {
            id: number;
            username?: string | null;
            first_name?: string | null;
            last_name?: string | null;
        };
        chat: {
            id: number;
            type?: string;
            username?: string | null;
        };
        text?: string;
    };
}

export interface TelegramSendResult {
    ok: boolean;
    status: number | null;
    description: string | null;
    blocked: boolean;
    skipped?: boolean;
}

export interface AwaitingFeedbackLinkRecord {
    id: string;
    registrationId: string;
    feedbackExpiresAt: Date | null;
    registration: {
        id: string;
        eventId: string;
        userName: string;
        event: {
            id: string;
            title: string;
        };
    };
}

export interface LinkedRegisteredEventRecord {
    id: string;
    title: string;
    theme: string;
    scheduledAt: Date;
    locationType: LocationType;
    locationName: string;
    collaborator: string | null;
    status: EventStatus;
}

export interface TelegramWebhookDependencies {
    sendMessage?: (chatId: string, text: string) => Promise<TelegramSendResult>;
    findAwaitingFeedbackLinks?: (chatId: string) => Promise<AwaitingFeedbackLinkRecord[]>;
    clearAwaitingFeedbackLinks?: (linkIds: string[]) => Promise<void>;
    saveFeedbackAndClearAwaiting?: (args: {
        linkId: string;
        registrationId: string;
        eventId: string;
        feedbackText: string;
        sentiment: Sentiment | null;
        confidence: number | null;
        submittedAt: Date;
    }) => Promise<{ id: string }>;
    classifySentiment?: (input: {
        text: string;
        eventId?: string | null;
    }) => Promise<SafeSentimentClassification>;
    findRegisteredEventsByChatId?: (chatId: string) => Promise<LinkedRegisteredEventRecord[]>;
    findUpcomingEvents?: (now: Date, limit: number) => Promise<UpcomingEventRecord[]>;
    callAiChat?: (
        payload: AiChatRequest,
        options: RequestAiChatOptions,
    ) => Promise<{ requestId: string; data: AiChatResponse }>;
    saveChatLog?: (data: ChatLogCreateInput) => Promise<void>;
    now?: () => Date;
    generateRequestId?: () => string;
    adminGroupChatId?: string;
    webBaseUrl?: string;
    chatRateLimiter?: SlidingWindowLimiter;
    rateLimitNoticeLimiter?: SlidingWindowLimiter;
}

export function verifyTelegramWebhookSecret(providedSecret: string | undefined): void {
    const expectedSecret = env.telegramWebhookSecret;
    // Fail-closed: tanpa secret, siapa pun bisa mengirim update palsu (mis. /stop atas nama chat lain).
    if (!expectedSecret) {
        throw new AppError(errors.TELEGRAM_BOT_UNCONFIGURED);
    }

    if (!providedSecret) {
        throw new AppError(errors.INVALID_WEBHOOK_SECRET);
    }

    const expectedBuf = Buffer.from(expectedSecret, "utf8");
    const providedBuf = Buffer.from(providedSecret, "utf8");

    if (expectedBuf.length !== providedBuf.length) {
        throw new AppError(errors.INVALID_WEBHOOK_SECRET);
    }

    if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        throw new AppError(errors.INVALID_WEBHOOK_SECRET);
    }
}

export async function sendTelegramMessage(
    chatId: string,
    text: string,
    options: { botToken?: string; fetchImpl?: typeof fetch; timeoutMs?: number } = {},
): Promise<TelegramSendResult> {
    const botToken = (options.botToken ?? env.telegramBotToken).trim();
    if (!botToken) {
        return {
            ok: false,
            status: null,
            description: "TELEGRAM_BOT_TOKEN belum diatur",
            blocked: false,
            skipped: true,
        };
    }

    const fetchImpl = options.fetchImpl ?? fetch;
    const timeoutMs = options.timeoutMs ?? TELEGRAM_API_TIMEOUT_MS;
    const url = `https://api.telegram.org/bot${botToken}/sendMessage`;

    try {
        const response = await fetchImpl(url, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
                chat_id: chatId,
                text,
            }),
            signal: AbortSignal.timeout(timeoutMs),
        });

        const rawText = await response.text();
        let description: string | null = null;
        if (rawText.length > 0) {
            try {
                const parsed = JSON.parse(rawText) as { description?: unknown };
                if (typeof parsed.description === "string") {
                    description = parsed.description;
                }
            } catch {
                description = rawText;
            }
        }

        if (!response.ok) {
            const blocked =
                response.status === 403 ||
                (description !== null && /blocked|deactivated|chat not found/i.test(description));
            console.error(
                `[Telegram] sendMessage gagal (chat_id=${chatId}, status=${response.status}, blocked=${blocked}):`,
                description ?? rawText,
            );
            return {
                ok: false,
                status: response.status,
                description: description ?? `HTTP ${response.status}`,
                blocked,
            };
        }

        return {
            ok: true,
            status: response.status,
            description: null,
            blocked: false,
        };
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[Telegram] sendMessage network error (chat_id=${chatId}):`, message);
        return {
            ok: false,
            status: null,
            description: message,
            blocked: false,
        };
    }
}

export function formatTelegramSenderDisplayName(
    from:
        | {
              id?: number;
              username?: string | null;
              first_name?: string | null;
              last_name?: string | null;
          }
        | undefined,
    chatId: string,
): string {
    const fullName = [from?.first_name?.trim(), from?.last_name?.trim()]
        .filter((part): part is string => Boolean(part))
        .join(" ");
    const cleanUsername = from?.username?.trim().replace(/^@/, "") ?? "";

    if (fullName && cleanUsername) {
        return `${fullName} (@${cleanUsername})`;
    }
    if (fullName) {
        return fullName;
    }
    if (cleanUsername) {
        return `@${cleanUsername}`;
    }
    return `Peserta (chat_id: ${chatId})`;
}

function buildEventRegistrationUrl(eventId: string, webBaseUrl: string): string {
    const cleanBase = webBaseUrl.trim().replace(/\/+$/, "");
    return `${cleanBase}/events/${eventId}`;
}

async function defaultSaveChatLog(data: ChatLogCreateInput): Promise<void> {
    try {
        await prisma.chatLog.create({ data });
    } catch (err) {
        console.error("Failed to write Telegram ChatLog:", err);
    }
}

async function recordSimpleTelegramCommandLog(
    saveChatLog: (data: ChatLogCreateInput) => Promise<void>,
    params: {
        chatId: string;
        eventId?: string | null;
        message: string;
        reply: string;
        route: string;
        requestId: string;
    },
) {
    await saveChatLog({
        channel: ChatChannel.telegram,
        sessionId: `tg_${params.chatId}`,
        telegramChatId: params.chatId,
        eventId: params.eventId ?? null,
        message: params.message,
        reply: params.reply,
        intent: null,
        confidence: null,
        isConfident: true,
        route: params.route,
        modelUsed: null,
        fallbackUsed: false,
        escalateToAdmin: false,
        latencyMs: null,
        errorCode: null,
        requestId: params.requestId,
    });
}

async function defaultFindAwaitingFeedbackLinks(
    chatId: string,
): Promise<AwaitingFeedbackLinkRecord[]> {
    return prisma.telegramLink.findMany({
        where: {
            chatId,
            awaitingFeedback: true,
        },
        orderBy: { updatedAt: "desc" },
        select: {
            id: true,
            registrationId: true,
            feedbackExpiresAt: true,
            registration: {
                select: {
                    id: true,
                    eventId: true,
                    userName: true,
                    event: {
                        select: {
                            id: true,
                            title: true,
                        },
                    },
                },
            },
        },
    });
}

async function defaultClearAwaitingFeedbackLinks(linkIds: string[]): Promise<void> {
    if (linkIds.length === 0) {
        return;
    }
    await prisma.telegramLink.updateMany({
        where: { id: { in: linkIds } },
        data: {
            awaitingFeedback: false,
            feedbackExpiresAt: null,
        },
    });
}

async function defaultSaveFeedbackAndClearAwaiting(args: {
    linkId: string;
    registrationId: string;
    eventId: string;
    feedbackText: string;
    sentiment: Sentiment | null;
    confidence: number | null;
    submittedAt: Date;
}): Promise<{ id: string }> {
    return prisma.$transaction(async (tx) => {
        const feedback = await tx.feedback.upsert({
            where: { registrationId: args.registrationId },
            create: {
                registrationId: args.registrationId,
                eventId: args.eventId,
                feedbackText: args.feedbackText,
                sentiment: args.sentiment,
                confidence: args.confidence,
                submittedAt: args.submittedAt,
            },
            update: {
                feedbackText: args.feedbackText,
                sentiment: args.sentiment,
                confidence: args.confidence,
                submittedAt: args.submittedAt,
            },
            select: { id: true },
        });

        await tx.telegramLink.update({
            where: { id: args.linkId },
            data: {
                awaitingFeedback: false,
                feedbackExpiresAt: null,
            },
        });

        return feedback;
    });
}

async function defaultFindRegisteredEventsByChatId(
    chatId: string,
): Promise<LinkedRegisteredEventRecord[]> {
    const links = await prisma.telegramLink.findMany({
        where: { chatId },
        select: {
            registration: {
                select: {
                    event: {
                        select: {
                            id: true,
                            title: true,
                            theme: true,
                            scheduledAt: true,
                            locationType: true,
                            locationName: true,
                            collaborator: true,
                            status: true,
                        },
                    },
                },
            },
        },
    });

    const uniqueByEventId = new Map<string, LinkedRegisteredEventRecord>();
    for (const link of links) {
        const event = link.registration.event;
        if (!uniqueByEventId.has(event.id)) {
            uniqueByEventId.set(event.id, event);
        }
    }

    return Array.from(uniqueByEventId.values()).sort(
        (a, b) => a.scheduledAt.getTime() - b.scheduledAt.getTime(),
    );
}

async function defaultFindUpcomingEvents(now: Date, limit: number): Promise<UpcomingEventRecord[]> {
    return prisma.event.findMany({
        where: {
            status: EventStatus.published,
            scheduledAt: { gt: now },
        },
        orderBy: { scheduledAt: "asc" },
        take: limit,
        select: {
            id: true,
            title: true,
            scheduledAt: true,
            locationName: true,
        },
    });
}

async function handleStartCommand(
    chatId: string,
    username: string | null,
    token: string | undefined,
    sendMessage: (chatId: string, text: string) => Promise<TelegramSendResult>,
    saveChatLog: (data: ChatLogCreateInput) => Promise<void>,
    requestId: string,
) {
    if (!token) {
        const reply =
            "Halo! Selamat datang di Javara Events Bot. Gunakan tautan pendaftaran yang memuat token /start untuk menghubungkan akun pendaftaran event Anda, atau kirim /stop untuk berhenti menerima notifikasi.";
        await sendMessage(chatId, reply);
        await recordSimpleTelegramCommandLog(saveChatLog, {
            chatId,
            message: "/start",
            reply,
            route: "telegram_start_no_token",
            requestId,
        });
        return { action: "start_missing_token", linked: false };
    }

    const registration = await prisma.registration.findUnique({
        where: { telegramLinkToken: token },
        include: {
            event: {
                select: { id: true, title: true },
            },
        },
    });

    if (!registration) {
        const reply =
            "Tautan aktivasi tidak valid atau sudah digunakan. Silakan periksa kembali tautan pendaftaran event Anda.";
        await sendMessage(chatId, reply);
        await recordSimpleTelegramCommandLog(saveChatLog, {
            chatId,
            message: `/start ${token}`,
            reply,
            route: "telegram_start_invalid_token",
            requestId,
        });
        return { action: "start_invalid_token", linked: false };
    }

    if (!registration.telegramOptIn) {
        const reply =
            "Pendaftaran ini belum mengaktifkan opt-in notifikasi Telegram. Silakan hubungi panitia Javara jika ingin mengaktifkannya.";
        await sendMessage(chatId, reply);
        await recordSimpleTelegramCommandLog(saveChatLog, {
            chatId,
            eventId: registration.eventId,
            message: `/start ${token}`,
            reply,
            route: "telegram_start_opt_in_disabled",
            requestId,
        });
        return { action: "start_opt_in_disabled", linked: false };
    }

    await prisma.$transaction(async (tx) => {
        await tx.telegramLink.upsert({
            where: { registrationId: registration.id },
            create: {
                registrationId: registration.id,
                chatId,
                telegramUsername: username,
                awaitingFeedback: false,
                feedbackExpiresAt: null,
            },
            update: {
                chatId,
                telegramUsername: username,
                awaitingFeedback: false,
                feedbackExpiresAt: null,
            },
        });

        await tx.registration.update({
            where: { id: registration.id },
            data: { telegramLinkToken: null },
        });
    });

    const reply = `Akun Anda (${registration.userName}) berhasil terhubung dengan pendaftaran event "${registration.event.title}". Anda akan menerima pengingat dan undangan ulasan di chat ini.`;
    await sendMessage(chatId, reply);
    await recordSimpleTelegramCommandLog(saveChatLog, {
        chatId,
        eventId: registration.eventId,
        message: `/start ${token}`,
        reply,
        route: "telegram_linked",
        requestId,
    });

    return {
        action: "linked",
        linked: true,
        registration_id: registration.id,
        event_id: registration.eventId,
    };
}

async function handleStopCommand(
    chatId: string,
    sendMessage: (chatId: string, text: string) => Promise<TelegramSendResult>,
    saveChatLog: (data: ChatLogCreateInput) => Promise<void>,
    requestId: string,
) {
    const deleted = await prisma.telegramLink.deleteMany({
        where: { chatId },
    });

    const reply =
        deleted.count > 0
            ? "Notifikasi Telegram Javara Events telah dihentikan dan tautan chat Anda sudah dihapus. Kirim /start <token> kapan saja jika ingin menghubungkan kembali."
            : "Tidak ada tautan notifikasi Telegram aktif yang terdaftar untuk chat ini.";

    await sendMessage(chatId, reply);
    await recordSimpleTelegramCommandLog(saveChatLog, {
        chatId,
        message: "/stop",
        reply,
        route: "telegram_stop",
        requestId,
    });

    return {
        action: "stopped",
        unlinked_count: deleted.count,
    };
}

export async function processTelegramWebhook(
    payload: TelegramUpdatePayload,
    deps: TelegramWebhookDependencies = {},
) {
    const msg = payload.message;
    if (!msg || typeof msg.text !== "string") {
        return { ignored: true, reason: "no_text_message" };
    }

    if (msg.chat.type !== "private") {
        return { ignored: true, reason: "non_private_chat" };
    }

    const sendMessage = deps.sendMessage ?? sendTelegramMessage;
    const saveChatLog = deps.saveChatLog ?? defaultSaveChatLog;
    const now = (deps.now ?? (() => new Date()))();
    const requestId = (deps.generateRequestId ?? (() => crypto.randomUUID()))();

    const chatId = String(msg.chat.id);
    const text = msg.text.trim();
    const rawUsername = msg.from?.username ?? msg.chat.username ?? null;
    const username = rawUsername ? rawUsername.trim().replace(/^@/, "") : null;

    if (text === "/stop" || text.startsWith("/stop@")) {
        return handleStopCommand(chatId, sendMessage, saveChatLog, requestId);
    }

    if (text === "/start" || text.startsWith("/start ") || text.startsWith("/start@")) {
        const parts = text.split(/\s+/);
        const token = parts[1]?.trim();
        return handleStartCommand(chatId, username, token, sendMessage, saveChatLog, requestId);
    }

    if (text.length === 0) {
        return { ignored: true, reason: "empty_text" };
    }

    // 1. Cek apakah peserta sedang dalam jendela balasan feedback H+1 (48 jam — WBS 4.7.9)
    const findAwaitingFeedbackLinks =
        deps.findAwaitingFeedbackLinks ?? defaultFindAwaitingFeedbackLinks;
    const clearAwaitingFeedbackLinks =
        deps.clearAwaitingFeedbackLinks ?? defaultClearAwaitingFeedbackLinks;

    const awaitingLinks = await findAwaitingFeedbackLinks(chatId);
    const expiredIds: string[] = [];
    let activeFeedbackLink: AwaitingFeedbackLinkRecord | null = null;

    for (const link of awaitingLinks) {
        if (link.feedbackExpiresAt !== null && link.feedbackExpiresAt.getTime() < now.getTime()) {
            expiredIds.push(link.id);
            continue;
        }
        if (!activeFeedbackLink) {
            activeFeedbackLink = link;
        }
    }

    if (expiredIds.length > 0) {
        await clearAwaitingFeedbackLinks(expiredIds);
    }

    if (activeFeedbackLink) {
        const normalizedFeedback = normalizeSentimentText(text);
        const classifySentiment = deps.classifySentiment ?? classifyFeedbackSentimentSafe;
        const saveFeedbackAndClearAwaiting =
            deps.saveFeedbackAndClearAwaiting ?? defaultSaveFeedbackAndClearAwaiting;

        const classification = await classifySentiment({
            text: normalizedFeedback,
            eventId: activeFeedbackLink.registration.eventId,
        });

        const saved = await saveFeedbackAndClearAwaiting({
            linkId: activeFeedbackLink.id,
            registrationId: activeFeedbackLink.registrationId,
            eventId: activeFeedbackLink.registration.eventId,
            feedbackText: normalizedFeedback,
            sentiment: classification.sentiment,
            confidence: classification.confidence,
            submittedAt: now,
        });

        const thankYouReply = `Terima kasih atas ulasan Anda untuk event "${activeFeedbackLink.registration.event.title}"! Masukan Anda sangat membantu Javara meningkatkan kualitas event ke depannya.`;
        await sendMessage(chatId, thankYouReply);

        return {
            ignored: false,
            action: "feedback_recorded",
            feedback_id: saved.id,
            event_id: activeFeedbackLink.registration.eventId,
            sentiment: classification.sentiment,
        };
    }

    // 2. Pesan teks biasa diteruskan ke AI /chat, dengan batas pesan per chat_id.
    const chatRateLimiter = deps.chatRateLimiter ?? defaultTelegramChatLimiter;
    const sessionKey = `tg:${chatId}`;
    if (!chatRateLimiter.consume([sessionKey]).allowed) {
        const noticeLimiter = deps.rateLimitNoticeLimiter ?? defaultTelegramRateLimitNoticeLimiter;
        const notified = noticeLimiter.consume([sessionKey]).allowed;
        if (notified) {
            console.warn(`[Telegram] Rate limit chatbot tercapai (chat_id=${chatId}).`);
            await sendMessage(chatId, TELEGRAM_RATE_LIMIT_REPLY);
        }
        return { ignored: true, reason: "rate_limited", notified };
    }

    const findRegisteredEventsByChatId =
        deps.findRegisteredEventsByChatId ?? defaultFindRegisteredEventsByChatId;
    const findUpcomingEvents = deps.findUpcomingEvents ?? defaultFindUpcomingEvents;
    const callAiChat = deps.callAiChat ?? requestAiChat;
    const webBaseUrl = deps.webBaseUrl ?? env.webBaseUrl;
    const adminGroupChatId = (deps.adminGroupChatId ?? env.telegramAdminGroupChatId).trim();

    const [registeredRecords, upcomingRecords] = await Promise.all([
        findRegisteredEventsByChatId(chatId),
        findUpcomingEvents(now, UPCOMING_EVENTS_LIMIT),
    ]);

    const registeredEvents: EventContextItem[] = registeredRecords.map((item) => ({
        id: item.id,
        title: item.title,
        theme: item.theme || null,
        scheduled_at: item.scheduledAt.toISOString(),
        location_type: item.locationType,
        location_name: item.locationName,
        collaborator: item.collaborator ?? null,
        status: item.status,
        registration_url: buildEventRegistrationUrl(item.id, webBaseUrl),
    }));

    const upcomingEvents: UpcomingEventItem[] = upcomingRecords.map((item) => ({
        id: item.id,
        title: item.title,
        scheduled_at: item.scheduledAt.toISOString(),
        location_name: item.locationName,
        registration_url: buildEventRegistrationUrl(item.id, webBaseUrl),
    }));

    const sessionId = `tg_${chatId}`;
    const chatMessageForAi =
        text.length > TELEGRAM_CHAT_MAX_MESSAGE_LENGTH
            ? text.slice(0, TELEGRAM_CHAT_MAX_MESSAGE_LENGTH).trim()
            : text;

    const aiPayload: AiChatRequest = {
        message: chatMessageForAi,
        channel: ChatChannel.telegram,
        session_id: sessionId,
        telegram_chat_id: msg.chat.id,
        event_context: {
            current_event: null,
            registered_events: registeredEvents,
            upcoming_events: upcomingEvents,
        },
    };

    const startedAt = Date.now();
    try {
        const { requestId: resolvedRequestId, data: aiResponse } = await callAiChat(aiPayload, {
            requestId,
        });

        let escalatedToGroup = false;
        if (aiResponse.escalate_to_admin) {
            if (adminGroupChatId) {
                const senderLabel = formatTelegramSenderDisplayName(msg.from, chatId);
                const eventLine =
                    registeredEvents.length > 0
                        ? `\nEvent terdaftar: ${registeredEvents.map((e) => e.title).join(", ")}`
                        : "";
                const escalationText =
                    `[Eskalasi Admin - Tanya Javara]\n` +
                    `Pengirim: ${senderLabel}\n` +
                    `Chat ID: ${chatId}${eventLine}\n` +
                    `Pesan: ${text}`;

                const groupRes = await sendMessage(adminGroupChatId, escalationText);
                escalatedToGroup = groupRes.ok;
            } else {
                console.warn(
                    `[Telegram] Eskalasi admin dipicu (chat_id=${chatId}), tetapi TELEGRAM_ADMIN_GROUP_CHAT_ID belum dikonfigurasi.`,
                );
            }
        }

        await sendMessage(chatId, aiResponse.reply);

        await saveChatLog({
            channel: ChatChannel.telegram,
            sessionId,
            telegramChatId: chatId,
            eventId: registeredEvents[0]?.id ?? null,
            message: text,
            reply: aiResponse.reply,
            intent: aiResponse.intent,
            confidence: aiResponse.confidence,
            isConfident: aiResponse.is_confident,
            route: aiResponse.route,
            modelUsed: aiResponse.model_used,
            fallbackUsed: aiResponse.fallback_used,
            escalateToAdmin: aiResponse.escalate_to_admin,
            latencyMs: aiResponse.latency_ms,
            errorCode: null,
            requestId: resolvedRequestId,
        });

        return {
            ignored: false,
            action: "chat_replied",
            route: aiResponse.route,
            escalated: aiResponse.escalate_to_admin,
            escalated_to_group: escalatedToGroup,
        };
    } catch (err) {
        const elapsedMs = Date.now() - startedAt;
        const errorCode = err instanceof AppError ? err.code : errors.INTERNAL_SERVER_ERROR.code;

        await sendMessage(chatId, TELEGRAM_AI_BUSY_REPLY);

        await saveChatLog({
            channel: ChatChannel.telegram,
            sessionId,
            telegramChatId: chatId,
            eventId: registeredEvents[0]?.id ?? null,
            message: text,
            reply: null,
            intent: null,
            confidence: null,
            isConfident: null,
            route: null,
            modelUsed: null,
            fallbackUsed: false,
            escalateToAdmin: false,
            latencyMs: elapsedMs,
            errorCode,
            requestId,
        });

        return {
            ignored: false,
            action: "chat_error_fallback",
            error_code: errorCode,
        };
    }
}

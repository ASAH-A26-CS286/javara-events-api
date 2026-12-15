import crypto from "node:crypto";
import { env } from "../config/env";
import { ChatChannel, EventStatus, LocationType } from "../constants/enums";
import { AppError, errors } from "../constants/errors";
import { prisma } from "../lib/prisma";

export const AI_CHAT_TIMEOUT_MS = 30_000;
export const UPCOMING_EVENTS_LIMIT = 5;

export type ChatRouteType =
    "event_context" | "template" | "rag" | "escalate" | "out_of_scope" | "clarification";

export interface EventContextItem {
    id: string;
    title: string;
    theme: string | null;
    scheduled_at: string;
    location_type: LocationType;
    location_name: string;
    collaborator: string | null;
    status: EventStatus;
    registration_url: string;
}

export interface UpcomingEventItem {
    id: string;
    title: string;
    scheduled_at: string;
    location_name: string;
    registration_url: string;
}

export interface AiChatEventContext {
    current_event: EventContextItem | null;
    registered_events: EventContextItem[];
    upcoming_events: UpcomingEventItem[];
}

export interface AiChatRequest {
    message: string;
    channel: ChatChannel;
    session_id: string;
    telegram_chat_id: number | null;
    event_context: AiChatEventContext;
}

export interface AiChatResponse {
    reply: string;
    intent: string;
    confidence: number;
    is_confident: boolean;
    route: ChatRouteType;
    model_used: string;
    fallback_used: boolean;
    escalate_to_admin: boolean;
    latency_ms: number;
}

export interface WebChatInput {
    message: string;
    session_id: string;
    event_id?: string | null;
}

export interface WebChatData {
    reply: string;
    session_id: string;
    route: ChatRouteType;
}

export interface ChatEventRecord {
    id: string;
    title: string;
    theme: string;
    scheduledAt: Date;
    locationType: LocationType;
    locationName: string;
    collaborator: string | null;
    status: EventStatus;
}

export interface UpcomingEventRecord {
    id: string;
    title: string;
    scheduledAt: Date;
    locationName: string;
}

export interface ChatLogCreateInput {
    channel: ChatChannel;
    sessionId: string;
    telegramChatId: string | null;
    eventId: string | null;
    message: string;
    reply: string | null;
    intent: string | null;
    confidence: number | null;
    isConfident: boolean | null;
    route: string | null;
    modelUsed: string | null;
    fallbackUsed: boolean;
    escalateToAdmin: boolean;
    latencyMs: number | null;
    errorCode: string | null;
    requestId: string;
}

export interface RequestAiChatOptions {
    requestId?: string;
    timeoutMs?: number;
    aiServiceUrl?: string;
    aiInternalApiKey?: string;
    fetchImpl?: typeof fetch;
}

export interface WebChatDependencies {
    findEventById?: (eventId: string) => Promise<ChatEventRecord | null>;
    findUpcomingEvents?: (now: Date, limit: number) => Promise<UpcomingEventRecord[]>;
    saveChatLog?: (data: ChatLogCreateInput) => Promise<void>;
    callAiChat?: (
        payload: AiChatRequest,
        options: RequestAiChatOptions,
    ) => Promise<{ requestId: string; data: AiChatResponse }>;
    now?: () => Date;
    generateRequestId?: () => string;
    webBaseUrl?: string;
}

interface AiErrorEnvelope {
    error?: {
        code?: unknown;
        message?: unknown;
        details?: unknown;
    };
}

function buildEventRegistrationUrl(eventId: string, webBaseUrl: string): string {
    const cleanBase = webBaseUrl.trim().replace(/\/+$/, "");
    return `${cleanBase}/events/${eventId}`;
}

function extractAiErrorInfo(parsedBody: unknown): {
    code: string | null;
    details: unknown;
} {
    if (typeof parsedBody !== "object" || parsedBody === null) {
        return { code: null, details: null };
    }

    const envelope = parsedBody as AiErrorEnvelope;
    const code = typeof envelope.error?.code === "string" ? envelope.error.code : null;
    return { code, details: envelope.error?.details ?? null };
}

function isValidAiChatResponse(value: unknown): value is AiChatResponse {
    if (typeof value !== "object" || value === null) {
        return false;
    }

    const candidate = value as Record<string, unknown>;
    return (
        typeof candidate.reply === "string" &&
        typeof candidate.intent === "string" &&
        typeof candidate.confidence === "number" &&
        typeof candidate.is_confident === "boolean" &&
        typeof candidate.route === "string" &&
        typeof candidate.model_used === "string" &&
        typeof candidate.fallback_used === "boolean" &&
        typeof candidate.escalate_to_admin === "boolean" &&
        typeof candidate.latency_ms === "number"
    );
}

/**
 * Klien reusable untuk memanggil POST /chat pada javara-events-ai
 * sesuai API contract, termasuk pemetaan kode error-nya.
 */
export async function requestAiChat(
    payload: AiChatRequest,
    options: RequestAiChatOptions = {},
): Promise<{ requestId: string; data: AiChatResponse }> {
    const baseUrl = (options.aiServiceUrl ?? env.aiServiceUrl).trim().replace(/\/+$/, "");
    if (!baseUrl) {
        throw new AppError(errors.AI_SERVICE_URL_MISSING);
    }

    const requestId = options.requestId ?? crypto.randomUUID();
    const timeoutMs = options.timeoutMs ?? AI_CHAT_TIMEOUT_MS;
    const fetchImpl = options.fetchImpl ?? fetch;

    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Request-Id": requestId,
    };
    const apiKey = (options.aiInternalApiKey ?? env.aiInternalApiKey).trim();
    if (apiKey.length > 0) {
        headers["X-API-Key"] = apiKey;
    }

    const url = `${baseUrl}/chat`;
    const startedAt = Date.now();

    let response: Response;
    try {
        response = await fetchImpl(url, {
            method: "POST",
            headers,
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (err) {
        const elapsedMs = Date.now() - startedAt;
        const isTimeout =
            err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");

        if (isTimeout) {
            console.warn(
                `[AI] Timeout calling /chat after ${elapsedMs}ms (request_id=${requestId})`,
            );
            throw new AppError(errors.AI_SERVICE_TIMEOUT);
        }

        console.error(
            `[AI] Network error calling /chat (request_id=${requestId}):`,
            err instanceof Error ? err.message : String(err),
        );
        throw new AppError(errors.AI_SERVICE_UNAVAILABLE);
    }

    const responseRequestId = response.headers.get("x-request-id") ?? requestId;
    const rawText = await response.text();
    let parsedBody: unknown = null;
    if (rawText.length > 0) {
        try {
            parsedBody = JSON.parse(rawText);
        } catch {
            parsedBody = rawText;
        }
    }

    if (!response.ok) {
        const { code: aiErrorCode, details } = extractAiErrorInfo(parsedBody);

        if (response.status === 503 || aiErrorCode === "MODEL_NOT_READY") {
            console.warn(
                `[AI] Service unavailable on /chat: status=${response.status} code=${aiErrorCode ?? "unknown"} (request_id=${responseRequestId})`,
            );
            throw new AppError(errors.AI_SERVICE_UNAVAILABLE);
        }

        console.error(
            `[AI] Error response on /chat: status=${response.status} code=${aiErrorCode ?? "unknown"} (request_id=${responseRequestId})`,
            details ?? "",
        );
        throw new AppError(errors.AI_SERVICE_ERROR);
    }

    if (!isValidAiChatResponse(parsedBody)) {
        console.error(`[AI] Malformed response on /chat (request_id=${responseRequestId})`);
        throw new AppError(errors.AI_SERVICE_ERROR);
    }

    return {
        requestId: responseRequestId,
        data: parsedBody,
    };
}

async function defaultFindEventById(eventId: string): Promise<ChatEventRecord | null> {
    return prisma.event.findUnique({
        where: { id: eventId },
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
    });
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

async function defaultSaveChatLog(data: ChatLogCreateInput): Promise<void> {
    await prisma.chatLog.create({ data });
}

export async function buildWebEventContext(
    eventId: string | null | undefined,
    deps: Pick<
        WebChatDependencies,
        "findEventById" | "findUpcomingEvents" | "now" | "webBaseUrl"
    > = {},
): Promise<AiChatEventContext> {
    const findEventById = deps.findEventById ?? defaultFindEventById;
    const findUpcomingEvents = deps.findUpcomingEvents ?? defaultFindUpcomingEvents;
    const now = (deps.now ?? (() => new Date()))();
    const webBaseUrl = deps.webBaseUrl ?? env.webBaseUrl;

    const trimmedEventId = eventId?.trim() ?? "";

    const [currentEventRecord, upcomingEventRecords] = await Promise.all([
        trimmedEventId.length > 0 ? findEventById(trimmedEventId) : Promise.resolve(null),
        findUpcomingEvents(now, UPCOMING_EVENTS_LIMIT),
    ]);

    if (trimmedEventId.length > 0 && !currentEventRecord) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    const currentEvent: EventContextItem | null = currentEventRecord
        ? {
              id: currentEventRecord.id,
              title: currentEventRecord.title,
              theme: currentEventRecord.theme || null,
              scheduled_at: currentEventRecord.scheduledAt.toISOString(),
              location_type: currentEventRecord.locationType,
              location_name: currentEventRecord.locationName,
              collaborator: currentEventRecord.collaborator ?? null,
              status: currentEventRecord.status,
              registration_url: buildEventRegistrationUrl(currentEventRecord.id, webBaseUrl),
          }
        : null;

    const upcomingEvents: UpcomingEventItem[] = upcomingEventRecords.map((item) => ({
        id: item.id,
        title: item.title,
        scheduled_at: item.scheduledAt.toISOString(),
        location_name: item.locationName,
        registration_url: buildEventRegistrationUrl(item.id, webBaseUrl),
    }));

    return {
        current_event: currentEvent,
        registered_events: [],
        upcoming_events: upcomingEvents,
    };
}

export async function sendWebChat(
    input: WebChatInput,
    deps: WebChatDependencies = {},
): Promise<{ requestId: string; data: WebChatData }> {
    const generateRequestId = deps.generateRequestId ?? (() => crypto.randomUUID());
    const callAiChat = deps.callAiChat ?? requestAiChat;
    const saveChatLog = deps.saveChatLog ?? defaultSaveChatLog;

    const requestId = generateRequestId();
    const sessionIdForAi = `web_${input.session_id}`;
    const eventContext = await buildWebEventContext(input.event_id, deps);
    const currentEventId = eventContext.current_event?.id ?? null;

    const aiPayload: AiChatRequest = {
        message: input.message,
        channel: ChatChannel.web,
        session_id: sessionIdForAi,
        telegram_chat_id: null,
        event_context: eventContext,
    };

    const startedAt = Date.now();
    try {
        const { requestId: resolvedRequestId, data: aiResponse } = await callAiChat(aiPayload, {
            requestId,
        });

        await saveChatLog({
            channel: ChatChannel.web,
            sessionId: sessionIdForAi,
            telegramChatId: null,
            eventId: currentEventId,
            message: input.message,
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
            requestId: resolvedRequestId,
            data: {
                reply: aiResponse.reply,
                session_id: input.session_id,
                route: aiResponse.route,
            },
        };
    } catch (err) {
        const elapsedMs = Date.now() - startedAt;
        const errorCode = err instanceof AppError ? err.code : errors.INTERNAL_SERVER_ERROR.code;

        try {
            await saveChatLog({
                channel: ChatChannel.web,
                sessionId: sessionIdForAi,
                telegramChatId: null,
                eventId: currentEventId,
                message: input.message,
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
        } catch (logErr) {
            console.error(
                `[Chat] Failed to persist error chat_log (request_id=${requestId}):`,
                logErr instanceof Error ? logErr.message : String(logErr),
            );
        }

        throw err;
    }
}

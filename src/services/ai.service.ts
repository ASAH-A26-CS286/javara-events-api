import { env } from "../config/env";
import { prisma } from "../lib/prisma";

const AI_REQUEST_TIMEOUT_MS = 25000;

export class AiServiceError extends Error {
    statusCode: number;
    code: string;
    details?: unknown;

    constructor(statusCode: number, code: string, message: string, details?: unknown) {
        super(message);
        this.name = "AiServiceError";
        this.statusCode = statusCode;
        this.code = code;
        this.details = details;
    }
}

export interface GenerateCaptionInput {
    event_id?: string;
    topic: string;
    tone?: string;
    platform?: string;
    language?: string;
    extra_context?: string | null;
}

export interface GenerateImageInput {
    event_id?: string;
    prompt: string;
    style?: string;
    aspect_ratio?: string;
    negative_prompt?: string | null;
}

function buildAiHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
    };

    const apiKey = env.aiInternalApiKey.trim();
    if (apiKey.length > 0) {
        headers["x-api-key"] = apiKey;
    }

    return headers;
}

function getAiEndpointUrl(path: "/generate-caption" | "/generate-image"): string {
    const baseUrl = env.aiServiceUrl.trim().replace(/\/+$/, "");
    if (!baseUrl) {
        throw new AiServiceError(
            503,
            "AI_SERVICE_URL_MISSING",
            "Konfigurasi AI_SERVICE_URL belum diatur pada server",
        );
    }

    return `${baseUrl}${path}`;
}

async function resolveEventContext(eventId?: string) {
    if (!eventId || eventId.trim().length === 0) {
        return null;
    }

    try {
        return await prisma.event.findUnique({
            where: { id: eventId.trim() },
            select: {
                id: true,
                title: true,
                description: true,
                location: true,
                status: true,
                startAt: true,
                endAt: true,
            },
        });
    } catch {
        return null;
    }
}

async function postToAiService(
    path: "/generate-caption" | "/generate-image",
    payload: Record<string, unknown>,
) {
    const url = getAiEndpointUrl(path);

    let response: Response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: buildAiHeaders(),
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(AI_REQUEST_TIMEOUT_MS),
        });
    } catch (err) {
        const isTimeout = err instanceof Error && err.name === "TimeoutError";
        throw new AiServiceError(
            502,
            isTimeout ? "AI_SERVICE_TIMEOUT" : "AI_SERVICE_UNREACHABLE",
            isTimeout
                ? "Permintaan ke AI service melewati batas waktu tunggu"
                : "Tidak dapat terhubung ke AI service",
        );
    }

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
        const errorMessage =
            typeof parsedBody === "object" &&
            parsedBody !== null &&
            "message" in parsedBody &&
            typeof (parsedBody as { message?: unknown }).message === "string"
                ? (parsedBody as { message: string }).message
                : `AI service mengembalikan status error ${response.status}`;

        throw new AiServiceError(
            response.status >= 400 && response.status < 600 ? response.status : 502,
            "AI_SERVICE_ERROR",
            errorMessage,
            parsedBody,
        );
    }

    return parsedBody;
}

export async function generateCaption(input: GenerateCaptionInput) {
    const eventContext = await resolveEventContext(input.event_id);

    const payload: Record<string, unknown> = {
        topic: input.topic,
        language: input.language || "id",
    };

    if (input.event_id) payload.event_id = input.event_id;
    if (input.tone) payload.tone = input.tone;
    if (input.platform) payload.platform = input.platform;
    if (input.extra_context) payload.extra_context = input.extra_context;
    if (eventContext) payload.event_context = eventContext;

    const result = await postToAiService("/generate-caption", payload);
    return {
        endpoint: "/generate-caption",
        result,
    };
}

export async function generateImage(input: GenerateImageInput) {
    const eventContext = await resolveEventContext(input.event_id);

    const payload: Record<string, unknown> = {
        prompt: input.prompt,
    };

    if (input.event_id) payload.event_id = input.event_id;
    if (input.style) payload.style = input.style;
    if (input.aspect_ratio) payload.aspect_ratio = input.aspect_ratio;
    if (input.negative_prompt) payload.negative_prompt = input.negative_prompt;
    if (eventContext) payload.event_context = eventContext;

    const result = await postToAiService("/generate-image", payload);
    return {
        endpoint: "/generate-image",
        result,
    };
}

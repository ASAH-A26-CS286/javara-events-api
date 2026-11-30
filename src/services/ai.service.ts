import { env } from "../config/env";
import { AppError, ErrorCode, errors } from "../constants/errors";
import { prisma } from "../lib/prisma";

const AI_REQUEST_TIMEOUT_MS = 25000;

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
        throw new AppError(errors.AI_SERVICE_URL_MISSING);
    }

    return `${baseUrl}${path}`;
}

async function resolveEventContext(eventId?: string) {
    if (!eventId || eventId.trim().length === 0) {
        return null;
    }

    const event = await prisma.event.findUnique({
        where: { id: eventId.trim() },
        select: {
            id: true,
            title: true,
            theme: true,
            description: true,
            scheduledAt: true,
            locationType: true,
            locationName: true,
            collaborator: true,
            status: true,
        },
    });

    if (!event) {
        return null;
    }

    return {
        id: event.id,
        title: event.title,
        theme: event.theme,
        description: event.description,
        scheduled_at: event.scheduledAt,
        location_type: event.locationType,
        location_name: event.locationName,
        collaborator: event.collaborator,
        status: event.status,
    };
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
        throw new AppError(isTimeout ? errors.AI_SERVICE_TIMEOUT : errors.AI_SERVICE_UNAVAILABLE);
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

        const status = response.status >= 400 && response.status < 600 ? response.status : 502;

        throw new AppError({
            code: ErrorCode.AI_SERVICE_ERROR,
            status,
            message: errorMessage,
        });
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

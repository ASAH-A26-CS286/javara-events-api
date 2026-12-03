import crypto from "node:crypto";
import { env } from "../config/env";
import { LocationType } from "../constants/enums";
import { AppError, errors } from "../constants/errors";
import { prisma } from "../lib/prisma";

export const AI_CAPTION_TIMEOUT_MS = 25_000;
export const AI_IMAGE_TIMEOUT_MS = 45_000;

export type ImageRatio = "4:5" | "9:16";

export interface PromoEventPayload {
    id: string;
    title: string;
    theme: string | null;
    scheduled_at: string;
    location_type: LocationType;
    location_name: string;
    collaborator: string | null;
}

export interface CaptionEventPayload extends PromoEventPayload {
    description: string | null;
    target_participants: number | null;
    registration_url: string | null;
}

export interface AiGenerateCaptionRequest {
    event: CaptionEventPayload;
    is_regenerate: boolean;
    attempt: number;
}

export interface AiGenerateCaptionResponse {
    caption: string;
    model_used: string;
    fallback_used: boolean;
    disclaimer: string;
    latency_ms: number;
}

export interface AiGenerateImageRequest {
    event: PromoEventPayload;
    ratios: ImageRatio[];
    is_regenerate: boolean;
}

export interface AiImageError {
    code: string;
    message: string;
}

export interface AiImageResult {
    ratio: ImageRatio;
    status: "success" | "failed";
    mime_type: "image/png" | null;
    width: number | null;
    height: number | null;
    image_base64: string | null;
    model_used: string | null;
    fallback_used: boolean;
    error: AiImageError | null;
}

export interface AiGenerateImageResponse {
    images: AiImageResult[];
    disclaimer: string;
    latency_ms: number;
}

export interface GenerateCaptionInput {
    event_id: string;
    is_regenerate?: boolean;
    attempt?: number;
    registration_url?: string | null;
}

export interface GenerateImageInput {
    event_id: string;
    ratios?: ImageRatio[];
    is_regenerate?: boolean;
}

interface AiErrorEnvelope {
    error?: {
        code?: unknown;
        message?: unknown;
        details?: unknown;
    };
}

function buildAiHeaders(requestId: string): Record<string, string> {
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Request-Id": requestId,
    };

    const apiKey = env.aiInternalApiKey.trim();
    if (apiKey.length > 0) {
        headers["X-API-Key"] = apiKey;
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

async function fetchEventForAi(eventId: string) {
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
            targetParticipants: true,
        },
    });

    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    return event;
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

async function postToAiService<TResponse>(
    path: "/generate-caption" | "/generate-image",
    payload: unknown,
    timeoutMs: number,
    requestId: string,
): Promise<{ requestId: string; data: TResponse }> {
    const url = getAiEndpointUrl(path);
    const startedAt = Date.now();

    let response: Response;
    try {
        response = await fetch(url, {
            method: "POST",
            headers: buildAiHeaders(requestId),
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(timeoutMs),
        });
    } catch (err) {
        const elapsedMs = Date.now() - startedAt;
        const isTimeout =
            err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");

        if (isTimeout) {
            console.warn(
                `[AI] Timeout calling ${path} after ${elapsedMs}ms (request_id=${requestId})`,
            );
            throw new AppError(errors.AI_SERVICE_TIMEOUT);
        }

        console.error(
            `[AI] Network error calling ${path} (request_id=${requestId}):`,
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
                `[AI] Service unavailable on ${path}: status=${response.status} code=${aiErrorCode ?? "unknown"} (request_id=${responseRequestId})`,
            );
            throw new AppError(errors.AI_SERVICE_UNAVAILABLE);
        }

        console.error(
            `[AI] Error response on ${path}: status=${response.status} code=${aiErrorCode ?? "unknown"} (request_id=${responseRequestId})`,
            details ?? "",
        );
        throw new AppError(errors.AI_SERVICE_ERROR);
    }

    if (typeof parsedBody !== "object" || parsedBody === null) {
        console.error(
            `[AI] Invalid non-JSON response on ${path} (request_id=${responseRequestId})`,
        );
        throw new AppError(errors.AI_SERVICE_ERROR);
    }

    return {
        requestId: responseRequestId,
        data: parsedBody as TResponse,
    };
}

export async function requestGenerateCaption(
    payload: AiGenerateCaptionRequest,
    requestId: string = crypto.randomUUID(),
): Promise<{ requestId: string; data: AiGenerateCaptionResponse }> {
    return postToAiService<AiGenerateCaptionResponse>(
        "/generate-caption",
        payload,
        AI_CAPTION_TIMEOUT_MS,
        requestId,
    );
}

export async function requestGenerateImage(
    payload: AiGenerateImageRequest,
    requestId: string = crypto.randomUUID(),
): Promise<{ requestId: string; data: AiGenerateImageResponse }> {
    return postToAiService<AiGenerateImageResponse>(
        "/generate-image",
        payload,
        AI_IMAGE_TIMEOUT_MS,
        requestId,
    );
}

export async function generateCaption(
    input: GenerateCaptionInput,
): Promise<{ requestId: string; data: AiGenerateCaptionResponse }> {
    const event = await fetchEventForAi(input.event_id);
    const trimmedUrl = input.registration_url?.trim();

    const payload: AiGenerateCaptionRequest = {
        event: {
            id: event.id,
            title: event.title,
            theme: event.theme || null,
            description: event.description ?? null,
            scheduled_at: event.scheduledAt.toISOString(),
            location_type: event.locationType,
            location_name: event.locationName,
            collaborator: event.collaborator ?? null,
            target_participants: event.targetParticipants > 0 ? event.targetParticipants : null,
            registration_url: trimmedUrl && trimmedUrl.length > 0 ? trimmedUrl : null,
        },
        is_regenerate: input.is_regenerate ?? false,
        attempt: input.attempt ?? 1,
    };

    return requestGenerateCaption(payload);
}

export async function generateImage(
    input: GenerateImageInput,
): Promise<{ requestId: string; data: AiGenerateImageResponse }> {
    const event = await fetchEventForAi(input.event_id);

    const payload: AiGenerateImageRequest = {
        event: {
            id: event.id,
            title: event.title,
            theme: event.theme || null,
            scheduled_at: event.scheduledAt.toISOString(),
            location_type: event.locationType,
            location_name: event.locationName,
            collaborator: event.collaborator ?? null,
        },
        ratios: input.ratios && input.ratios.length > 0 ? input.ratios : ["4:5", "9:16"],
        is_regenerate: input.is_regenerate ?? false,
    };

    return requestGenerateImage(payload);
}

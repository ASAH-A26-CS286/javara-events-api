import crypto from "node:crypto";
import { Prisma, PromoDraft } from "@prisma/client";
import { env } from "../config/env";
import { ImageStatus, LocationType } from "../constants/enums";
import { AppError, ErrorCode, errors } from "../constants/errors";
import { Paginated, PaginationQuery, paginate, toSkipTake } from "../lib/pagination";
import { prisma } from "../lib/prisma";
import {
    buildPromoImagePath,
    DEFAULT_SIGNED_URL_MINUTES,
    getSignedReadUrlWithExpiry,
    PROMO_IMAGE_DIMENSIONS,
    PROMO_IMAGE_MIME_TYPE,
    PromoImageRatio,
    uploadObject,
    validatePromoPngForRatio,
} from "../lib/storage";
import {
    AiGenerateCaptionRequest,
    AiGenerateCaptionResponse,
    AiGenerateImageRequest,
    AiGenerateImageResponse,
    AiImageResult,
    CaptionEventPayload,
    PromoEventPayload,
    requestGenerateCaption,
    requestGenerateImage,
} from "./ai.service";

export const PROMO_DRAFT_DISCLAIMER = "Draft AI — wajib ditinjau";
export const MAX_PROMO_DRAFTS_PER_EVENT_PER_DAY = 10;
export const MAX_PROMO_IMAGE_RETRIES_PER_DRAFT = 3;

const ALL_PROMO_RATIOS: readonly PromoImageRatio[] = ["4:5", "9:16"];
const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;

export interface PromoDraftImageView {
    ratio: PromoImageRatio;
    status: ImageStatus;
    model_used: string | null;
    fallback_used: boolean;
    error_code: string | null;
    signed_url: string | null;
    signed_url_expires_at: string | null;
}

export interface PromoDraftResponse {
    id: string;
    event_id: string;
    attempt: number;
    caption: string;
    caption_original: string;
    caption_model_used: string;
    caption_fallback_used: boolean;
    image_retry_count: number;
    images: PromoDraftImageView[];
    disclaimer: string;
    created_at: string;
    updated_at: string;
}

export interface PromoDraftDownloadResponse {
    draft_id: string;
    event_id: string;
    ratio: PromoImageRatio;
    file_name: string;
    object_path: string;
    signed_url: string;
    signed_url_expires_at: string;
}

export interface PromoEventRecord {
    id: string;
    title: string;
    theme: string;
    description: string | null;
    scheduledAt: Date;
    locationType: LocationType;
    locationName: string;
    collaborator: string | null;
    targetParticipants: number;
}

export interface PromoDraftDeps {
    findEventById: (eventId: string) => Promise<PromoEventRecord | null>;
    countDraftsInRange: (eventId: string, start: Date, end: Date) => Promise<number>;
    findLatestDraftAttempt: (eventId: string) => Promise<number>;
    createDraft: (data: Prisma.PromoDraftUncheckedCreateInput) => Promise<PromoDraft>;
    countDraftsByEvent: (eventId: string) => Promise<number>;
    listDraftsByEvent: (
        eventId: string,
        page: { skip: number; take: number },
    ) => Promise<PromoDraft[]>;
    findDraftById: (draftId: string) => Promise<PromoDraft | null>;
    updateDraft: (
        draftId: string,
        data: Prisma.PromoDraftUncheckedUpdateInput,
    ) => Promise<PromoDraft>;
    callGenerateCaption: (
        payload: AiGenerateCaptionRequest,
        requestId: string,
    ) => Promise<{ requestId: string; data: AiGenerateCaptionResponse }>;
    callGenerateImage: (
        payload: AiGenerateImageRequest,
        requestId: string,
    ) => Promise<{ requestId: string; data: AiGenerateImageResponse }>;
    uploadImage: (path: string, data: Buffer, contentType: string) => Promise<string>;
    signImageReadUrl: (
        path: string,
        minutes?: number,
    ) => Promise<{ url: string; expiresAt: string }>;
    now: () => Date;
    generateId: () => string;
}

interface ProcessedImageOutcome {
    path: string | null;
    status: ImageStatus;
    errorCode: string | null;
    modelUsed: string | null;
    fallbackUsed: boolean;
}

const defaultDeps: PromoDraftDeps = {
    findEventById: (eventId) =>
        prisma.event.findUnique({
            where: { id: eventId },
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
        }),
    countDraftsInRange: (eventId, start, end) =>
        prisma.promoDraft.count({
            where: {
                eventId,
                createdAt: {
                    gte: start,
                    lt: end,
                },
            },
        }),
    findLatestDraftAttempt: async (eventId) => {
        const latest = await prisma.promoDraft.findFirst({
            where: { eventId },
            orderBy: { attempt: "desc" },
            select: { attempt: true },
        });
        return latest?.attempt ?? 0;
    },
    createDraft: (data) => prisma.promoDraft.create({ data }),
    countDraftsByEvent: (eventId) => prisma.promoDraft.count({ where: { eventId } }),
    listDraftsByEvent: (eventId, { skip, take }) =>
        prisma.promoDraft.findMany({
            where: { eventId },
            // `id` sebagai tie-breaker agar urutan antar-halaman stabil.
            orderBy: [{ attempt: "desc" }, { createdAt: "desc" }, { id: "asc" }],
            skip,
            take,
        }),
    findDraftById: (draftId) => prisma.promoDraft.findUnique({ where: { id: draftId } }),
    updateDraft: (draftId, data) => prisma.promoDraft.update({ where: { id: draftId }, data }),
    callGenerateCaption: requestGenerateCaption,
    callGenerateImage: requestGenerateImage,
    uploadImage: uploadObject,
    signImageReadUrl: getSignedReadUrlWithExpiry,
    now: () => new Date(),
    generateId: () => crypto.randomUUID(),
};

/** Hitung rentang hari WIB (UTC+7) dalam UTC untuk batas 10 draft/event/hari (api-contract §4.1a). */
export function getWibDayRangeUtc(now: Date = new Date()): { start: Date; end: Date } {
    const wibMs = now.getTime() + WIB_OFFSET_MS;
    const wibDayStartMs = Math.floor(wibMs / DAY_MS) * DAY_MS;
    const startUtcMs = wibDayStartMs - WIB_OFFSET_MS;

    return {
        start: new Date(startUtcMs),
        end: new Date(startUtcMs + DAY_MS),
    };
}

function buildPromoEventPayload(event: PromoEventRecord): PromoEventPayload {
    return {
        id: event.id,
        title: event.title,
        theme: event.theme || null,
        scheduled_at: event.scheduledAt.toISOString(),
        location_type: event.locationType,
        location_name: event.locationName,
        collaborator: event.collaborator ?? null,
    };
}

function buildCaptionEventPayload(event: PromoEventRecord): CaptionEventPayload {
    return {
        ...buildPromoEventPayload(event),
        description: event.description ?? null,
        target_participants: event.targetParticipants > 0 ? event.targetParticipants : null,
        registration_url: `${env.webBaseUrl}/events/${event.id}`,
    };
}

function mapAiImageCallErrorCode(err: unknown): string {
    if (err instanceof AppError) {
        if (err.code === ErrorCode.AI_SERVICE_TIMEOUT) return "AI_SERVICE_TIMEOUT";
        if (err.code === ErrorCode.AI_SERVICE_UNAVAILABLE) return "AI_SERVICE_UNAVAILABLE";
        return "AI_SERVICE_ERROR";
    }
    return "AI_SERVICE_ERROR";
}

function decodeBase64Strict(raw: string): Buffer | null {
    const compact = raw.replace(/\s+/g, "");
    if (compact.length === 0 || compact.length % 4 !== 0 || !BASE64_PATTERN.test(compact)) {
        return null;
    }

    const decoded = Buffer.from(compact, "base64");
    return decoded.byteLength > 0 ? decoded : null;
}

async function validateAndUploadImage(
    eventId: string,
    draftId: string,
    ratio: PromoImageRatio,
    item: AiImageResult | undefined,
    deps: PromoDraftDeps,
): Promise<ProcessedImageOutcome> {
    if (!item || item.status !== "success" || !item.image_base64) {
        return {
            path: null,
            status: ImageStatus.failed,
            errorCode: "AI_IMAGE_FAILED",
            modelUsed: item?.model_used ?? null,
            fallbackUsed: item?.fallback_used ?? false,
        };
    }

    const expectedDims = PROMO_IMAGE_DIMENSIONS[ratio];
    const buffer = decodeBase64Strict(item.image_base64);

    if (
        !buffer ||
        item.mime_type !== PROMO_IMAGE_MIME_TYPE ||
        (item.width !== null && item.width !== expectedDims.width) ||
        (item.height !== null && item.height !== expectedDims.height)
    ) {
        return {
            path: null,
            status: ImageStatus.failed,
            errorCode: "INVALID_IMAGE",
            modelUsed: item.model_used ?? null,
            fallbackUsed: item.fallback_used,
        };
    }

    try {
        validatePromoPngForRatio(buffer, item.mime_type, ratio);
    } catch (err) {
        console.warn(
            `[PromoDraft] Validasi PNG gagal untuk draft=${draftId} ratio=${ratio}:`,
            err instanceof Error ? err.message : String(err),
        );
        return {
            path: null,
            status: ImageStatus.failed,
            errorCode: "INVALID_IMAGE",
            modelUsed: item.model_used ?? null,
            fallbackUsed: item.fallback_used,
        };
    }

    const objectPath = buildPromoImagePath(eventId, draftId, ratio);
    try {
        const storedPath = await deps.uploadImage(objectPath, buffer, PROMO_IMAGE_MIME_TYPE);
        return {
            path: storedPath,
            status: ImageStatus.success,
            errorCode: null,
            modelUsed: item.model_used ?? null,
            fallbackUsed: item.fallback_used,
        };
    } catch (err) {
        console.error(
            `[PromoDraft] Upload GCS gagal untuk draft=${draftId} ratio=${ratio}:`,
            err instanceof Error ? err.message : String(err),
        );
        return {
            path: null,
            status: ImageStatus.failed,
            errorCode: "UPLOAD_FAILED",
            modelUsed: item.model_used ?? null,
            fallbackUsed: item.fallback_used,
        };
    }
}

async function processRatiosFromAiResult(
    eventId: string,
    draftId: string,
    ratios: readonly PromoImageRatio[],
    imageCallResult: PromiseSettledResult<{ requestId: string; data: AiGenerateImageResponse }>,
    deps: PromoDraftDeps,
): Promise<{
    outcomes: Partial<Record<PromoImageRatio, ProcessedImageOutcome>>;
    imageLatencyMs: number | null;
}> {
    if (imageCallResult.status === "rejected") {
        const errorCode = mapAiImageCallErrorCode(imageCallResult.reason);
        const outcomes: Partial<Record<PromoImageRatio, ProcessedImageOutcome>> = {};
        for (const ratio of ratios) {
            outcomes[ratio] = {
                path: null,
                status: ImageStatus.failed,
                errorCode,
                modelUsed: null,
                fallbackUsed: false,
            };
        }
        return { outcomes, imageLatencyMs: null };
    }

    const aiImages = imageCallResult.value.data.images ?? [];
    const entries = await Promise.all(
        ratios.map(async (ratio) => {
            const matched = aiImages.find((img) => img.ratio === ratio);
            const outcome = await validateAndUploadImage(eventId, draftId, ratio, matched, deps);
            return [ratio, outcome] as const;
        }),
    );

    const outcomes: Partial<Record<PromoImageRatio, ProcessedImageOutcome>> = {};
    for (const [ratio, outcome] of entries) {
        outcomes[ratio] = outcome;
    }

    return {
        outcomes,
        imageLatencyMs:
            typeof imageCallResult.value.data.latency_ms === "number"
                ? imageCallResult.value.data.latency_ms
                : null,
    };
}

async function buildImageView(
    ratio: PromoImageRatio,
    status: ImageStatus,
    path: string | null,
    modelUsed: string | null,
    fallbackUsed: boolean,
    errorCode: string | null,
    deps: PromoDraftDeps,
): Promise<PromoDraftImageView> {
    let signedUrl: string | null = null;
    let signedUrlExpiresAt: string | null = null;

    if (status === ImageStatus.success && path) {
        try {
            const signed = await deps.signImageReadUrl(path, DEFAULT_SIGNED_URL_MINUTES);
            signedUrl = signed.url;
            signedUrlExpiresAt = signed.expiresAt;
        } catch (err) {
            console.warn(
                `[PromoDraft] Gagal membuat signed URL untuk path=${path}:`,
                err instanceof Error ? err.message : String(err),
            );
        }
    }

    return {
        ratio,
        status,
        model_used: modelUsed,
        fallback_used: fallbackUsed,
        error_code: errorCode,
        signed_url: signedUrl,
        signed_url_expires_at: signedUrlExpiresAt,
    };
}

export async function serializePromoDraft(
    draft: PromoDraft,
    deps: PromoDraftDeps = defaultDeps,
): Promise<PromoDraftResponse> {
    const [image4x5, image9x16] = await Promise.all([
        buildImageView(
            "4:5",
            draft.image4x5Status,
            draft.image4x5Path,
            draft.image4x5ModelUsed,
            draft.image4x5FallbackUsed,
            draft.image4x5ErrorCode,
            deps,
        ),
        buildImageView(
            "9:16",
            draft.image9x16Status,
            draft.image9x16Path,
            draft.image9x16ModelUsed,
            draft.image9x16FallbackUsed,
            draft.image9x16ErrorCode,
            deps,
        ),
    ]);

    return {
        id: draft.id,
        event_id: draft.eventId,
        attempt: draft.attempt,
        caption: draft.caption,
        caption_original: draft.captionOriginal,
        caption_model_used: draft.captionModelUsed,
        caption_fallback_used: draft.captionFallbackUsed,
        image_retry_count: draft.imageRetryCount,
        images: [image4x5, image9x16],
        disclaimer: PROMO_DRAFT_DISCLAIMER,
        created_at: draft.createdAt.toISOString(),
        updated_at: draft.updatedAt.toISOString(),
    };
}

export async function generatePromoDraftForEvent(
    eventId: string,
    adminId: string | null,
    deps: PromoDraftDeps = defaultDeps,
): Promise<PromoDraftResponse> {
    const event = await deps.findEventById(eventId);
    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    const { start, end } = getWibDayRangeUtc(deps.now());
    const todayCount = await deps.countDraftsInRange(event.id, start, end);
    if (todayCount >= MAX_PROMO_DRAFTS_PER_EVENT_PER_DAY) {
        throw new AppError(errors.PROMO_DAILY_LIMIT_EXCEEDED);
    }

    const latestAttempt = await deps.findLatestDraftAttempt(event.id);
    const attempt = latestAttempt + 1;
    const isRegenerate = latestAttempt > 0;
    const requestId = deps.generateId();

    const captionEvent = buildCaptionEventPayload(event);
    const imageEvent = buildPromoEventPayload(event);

    const [captionResult, imageResult] = await Promise.allSettled([
        deps.callGenerateCaption(
            {
                event: captionEvent,
                is_regenerate: isRegenerate,
                attempt,
            },
            requestId,
        ),
        deps.callGenerateImage(
            {
                event: imageEvent,
                ratios: [...ALL_PROMO_RATIOS],
                is_regenerate: isRegenerate,
            },
            requestId,
        ),
    ]);

    // Caption wajib ada (api-contract §4.1a step 3): bila gagal, draft tidak disimpan & gambar dibuang.
    if (captionResult.status === "rejected") {
        if (captionResult.reason instanceof AppError) {
            throw captionResult.reason;
        }
        throw new AppError(errors.AI_SERVICE_ERROR);
    }

    const captionData = captionResult.value.data;
    const draftId = deps.generateId();

    const { outcomes, imageLatencyMs } = await processRatiosFromAiResult(
        event.id,
        draftId,
        ALL_PROMO_RATIOS,
        imageResult,
        deps,
    );

    const img4x5 = outcomes["4:5"]!;
    const img9x16 = outcomes["9:16"]!;

    const eventSnapshot: Prisma.InputJsonObject = {
        id: captionEvent.id,
        title: captionEvent.title,
        theme: captionEvent.theme,
        description: captionEvent.description,
        scheduled_at: captionEvent.scheduled_at,
        location_type: captionEvent.location_type,
        location_name: captionEvent.location_name,
        collaborator: captionEvent.collaborator,
        target_participants: captionEvent.target_participants,
        registration_url: captionEvent.registration_url,
    };

    const created = await deps.createDraft({
        id: draftId,
        eventId: event.id,
        eventSnapshot,
        attempt,
        captionOriginal: captionData.caption,
        caption: captionData.caption,
        captionModelUsed: captionData.model_used,
        captionFallbackUsed: captionData.fallback_used,
        captionLatencyMs:
            typeof captionData.latency_ms === "number" ? captionData.latency_ms : null,
        image4x5Path: img4x5.path,
        image4x5Status: img4x5.status,
        image4x5ErrorCode: img4x5.errorCode,
        image4x5ModelUsed: img4x5.modelUsed,
        image4x5FallbackUsed: img4x5.fallbackUsed,
        image9x16Path: img9x16.path,
        image9x16Status: img9x16.status,
        image9x16ErrorCode: img9x16.errorCode,
        image9x16ModelUsed: img9x16.modelUsed,
        image9x16FallbackUsed: img9x16.fallbackUsed,
        imageLatencyMs,
        imageRetryCount: 0,
        requestId: captionResult.value.requestId,
        createdBy: adminId,
    });

    return serializePromoDraft(created, deps);
}

export async function listPromoDraftsByEvent(
    eventId: string,
    query: PaginationQuery,
    deps: PromoDraftDeps = defaultDeps,
): Promise<Paginated<PromoDraftResponse>> {
    const event = await deps.findEventById(eventId);
    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    const [totalItems, drafts] = await Promise.all([
        deps.countDraftsByEvent(event.id),
        deps.listDraftsByEvent(event.id, toSkipTake(query)),
    ]);
    // Signed URL hanya dibuat untuk draft di halaman ini, bukan seluruh riwayat.
    const items = await Promise.all(drafts.map((draft) => serializePromoDraft(draft, deps)));
    return paginate(items, query, totalItems);
}

export async function updatePromoDraftCaption(
    draftId: string,
    caption: string,
    deps: PromoDraftDeps = defaultDeps,
): Promise<PromoDraftResponse> {
    const existing = await deps.findDraftById(draftId);
    if (!existing) {
        throw new AppError(errors.PROMO_DRAFT_NOT_FOUND);
    }

    const updated = await deps.updateDraft(existing.id, {
        caption: caption.trim(),
    });

    return serializePromoDraft(updated, deps);
}

export async function getPromoDraftDownloadUrl(
    draftId: string,
    ratio: PromoImageRatio,
    deps: PromoDraftDeps = defaultDeps,
): Promise<PromoDraftDownloadResponse> {
    const draft = await deps.findDraftById(draftId);
    if (!draft) {
        throw new AppError(errors.PROMO_DRAFT_NOT_FOUND);
    }

    const status = ratio === "4:5" ? draft.image4x5Status : draft.image9x16Status;
    const objectPath = ratio === "4:5" ? draft.image4x5Path : draft.image9x16Path;

    if (status !== ImageStatus.success || !objectPath) {
        throw new AppError(errors.PROMO_IMAGE_NOT_AVAILABLE);
    }

    try {
        const signed = await deps.signImageReadUrl(objectPath, DEFAULT_SIGNED_URL_MINUTES);
        const ratioSlug = ratio === "4:5" ? "4x5" : "9x16";

        return {
            draft_id: draft.id,
            event_id: draft.eventId,
            ratio,
            file_name: `${draft.eventId}-${draft.id}-${ratioSlug}.png`,
            object_path: objectPath,
            signed_url: signed.url,
            signed_url_expires_at: signed.expiresAt,
        };
    } catch (err) {
        console.error(
            `[PromoDraft] Gagal membuat signed URL download untuk draft=${draft.id} ratio=${ratio}:`,
            err instanceof Error ? err.message : String(err),
        );
        throw new AppError(errors.STORAGE_UNAVAILABLE);
    }
}

export async function retryPromoDraftImages(
    draftId: string,
    requestedRatios?: PromoImageRatio[],
    deps: PromoDraftDeps = defaultDeps,
): Promise<PromoDraftResponse> {
    const draft = await deps.findDraftById(draftId);
    if (!draft) {
        throw new AppError(errors.PROMO_DRAFT_NOT_FOUND);
    }

    if (draft.imageRetryCount >= MAX_PROMO_IMAGE_RETRIES_PER_DRAFT) {
        throw new AppError(errors.PROMO_RETRY_LIMIT_EXCEEDED);
    }

    const statusByRatio: Record<PromoImageRatio, ImageStatus> = {
        "4:5": draft.image4x5Status,
        "9:16": draft.image9x16Status,
    };

    let targetRatios: PromoImageRatio[];
    if (requestedRatios && requestedRatios.length > 0) {
        const invalidRatios = requestedRatios.filter(
            (ratio) => statusByRatio[ratio] !== ImageStatus.failed,
        );
        if (invalidRatios.length > 0) {
            throw new AppError(errors.PROMO_RETRY_INVALID_RATIO, [
                {
                    field: "ratios",
                    reason: `Rasio ${invalidRatios.join(", ")} tidak berstatus gagal dan tidak dapat diulang`,
                },
            ]);
        }
        targetRatios = requestedRatios;
    } else {
        targetRatios = ALL_PROMO_RATIOS.filter(
            (ratio) => statusByRatio[ratio] === ImageStatus.failed,
        );
        if (targetRatios.length === 0) {
            throw new AppError(errors.PROMO_RETRY_INVALID_RATIO, [
                {
                    field: "ratios",
                    reason: "Tidak ada gambar berstatus gagal pada draft ini",
                },
            ]);
        }
    }

    const event = await deps.findEventById(draft.eventId);
    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    const requestId = deps.generateId();
    const [imageResult] = await Promise.allSettled([
        deps.callGenerateImage(
            {
                event: buildPromoEventPayload(event),
                ratios: targetRatios,
                is_regenerate: true,
            },
            requestId,
        ),
    ]);

    const { outcomes, imageLatencyMs } = await processRatiosFromAiResult(
        draft.eventId,
        draft.id,
        targetRatios,
        imageResult,
        deps,
    );

    const updateData: Prisma.PromoDraftUncheckedUpdateInput = {
        imageRetryCount: draft.imageRetryCount + 1,
        requestId,
    };

    if (imageLatencyMs !== null) {
        updateData.imageLatencyMs = imageLatencyMs;
    }

    const img4x5 = outcomes["4:5"];
    if (img4x5) {
        updateData.image4x5Path = img4x5.path;
        updateData.image4x5Status = img4x5.status;
        updateData.image4x5ErrorCode = img4x5.errorCode;
        updateData.image4x5ModelUsed = img4x5.modelUsed;
        updateData.image4x5FallbackUsed = img4x5.fallbackUsed;
    }

    const img9x16 = outcomes["9:16"];
    if (img9x16) {
        updateData.image9x16Path = img9x16.path;
        updateData.image9x16Status = img9x16.status;
        updateData.image9x16ErrorCode = img9x16.errorCode;
        updateData.image9x16ModelUsed = img9x16.modelUsed;
        updateData.image9x16FallbackUsed = img9x16.fallbackUsed;
    }

    const updated = await deps.updateDraft(draft.id, updateData);
    return serializePromoDraft(updated, deps);
}

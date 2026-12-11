import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { env } from "../config/env";
import { Sentiment } from "../constants/enums";
import { AppError, ErrorCode, errors } from "../constants/errors";
import { prisma } from "../lib/prisma";

export const AI_SENTIMENT_TIMEOUT_MS = 5_000;
export const AI_SENTIMENT_BATCH_TIMEOUT_MS = 60_000;
export const MAX_SENTIMENT_TEXT_LENGTH = 1_000;
export const MAX_SENTIMENT_BATCH_ITEMS = 100;
export const SINGLE_SENTIMENT_MAX_RETRIES = 1;

export interface PredictSentimentRequest {
    text: string;
    event_id?: string | null;
}

export interface PredictSentimentResponse {
    sentiment: Sentiment;
    confidence: number;
    model_used: string;
}

export interface SentimentBatchItem {
    id: string;
    text: string;
}

export interface SentimentBatchRequest {
    items: SentimentBatchItem[];
}

export interface SentimentBatchItemResult {
    id: string;
    sentiment: Sentiment;
    confidence: number;
}

export interface SentimentBatchResponse {
    results: SentimentBatchItemResult[];
    model_used: string;
}

export interface RequestSentimentOptions {
    requestId?: string;
    timeoutMs?: number;
    aiServiceUrl?: string;
    aiInternalApiKey?: string;
    fetchImpl?: typeof fetch;
    maxRetries?: number;
}

export interface SafeSentimentClassification {
    sentiment: Sentiment | null;
    confidence: number | null;
    modelUsed: string | null;
    requestId: string;
    errorCode: ErrorCode | null;
}

export interface FeedbackBackfillRecord {
    id: string;
    feedbackText: string;
}

export interface BackfillSentimentOptions {
    force?: boolean;
    dryRun?: boolean;
    eventId?: string;
    limit?: number;
    batchSize?: number;
    stopOnError?: boolean;
}

export interface BackfillSentimentSummary {
    totalMatched: number;
    processed: number;
    updated: number;
    skippedEmpty: number;
    batchesRun: number;
    failedBatches: number;
    failedItemIds: string[];
    modelUsed: string | null;
    dryRun: boolean;
}

export interface BackfillSentimentDeps {
    findFeedbacks?: (args: {
        where: Prisma.FeedbackWhereInput;
        take?: number;
    }) => Promise<FeedbackBackfillRecord[]>;
    updateFeedbackSentiment?: (args: {
        id: string;
        sentiment: Sentiment;
        confidence: number;
    }) => Promise<void>;
    callPredictSentimentBatch?: (
        items: SentimentBatchItem[],
        options?: RequestSentimentOptions,
    ) => Promise<{ requestId: string; data: SentimentBatchResponse }>;
    requestOptions?: RequestSentimentOptions;
}

interface AiErrorEnvelope {
    error?: {
        code?: unknown;
        message?: unknown;
        details?: unknown;
    };
}

class SentimentPostFailure extends Error {
    readonly appError: AppError;
    readonly retryable: boolean;

    constructor(appError: AppError, retryable: boolean) {
        super(appError.message);
        this.name = "SentimentPostFailure";
        this.appError = appError;
        this.retryable = retryable;
    }
}

function isValidSentiment(value: unknown): value is Sentiment {
    return value === Sentiment.positive || value === Sentiment.negative;
}

function isValidConfidence(value: unknown): value is number {
    return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= 1;
}

function isValidPredictSentimentResponse(value: unknown): value is PredictSentimentResponse {
    if (typeof value !== "object" || value === null) {
        return false;
    }
    const candidate = value as Record<string, unknown>;
    return (
        isValidSentiment(candidate.sentiment) &&
        isValidConfidence(candidate.confidence) &&
        typeof candidate.model_used === "string" &&
        candidate.model_used.length > 0
    );
}

function isValidSentimentBatchResponse(value: unknown): value is SentimentBatchResponse {
    if (typeof value !== "object" || value === null) {
        return false;
    }
    const candidate = value as Record<string, unknown>;
    if (
        !Array.isArray(candidate.results) ||
        typeof candidate.model_used !== "string" ||
        candidate.model_used.length === 0
    ) {
        return false;
    }

    return candidate.results.every((item) => {
        if (typeof item !== "object" || item === null) {
            return false;
        }
        const entry = item as Record<string, unknown>;
        return (
            typeof entry.id === "string" &&
            entry.id.length > 0 &&
            isValidSentiment(entry.sentiment) &&
            isValidConfidence(entry.confidence)
        );
    });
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

/** Trim teks feedback dan pangkas aman ke maks 1.000 karakter sesuai api-contract §2.3. */
export function normalizeSentimentText(rawText: string): string {
    const trimmed = rawText.trim();
    if (trimmed.length <= MAX_SENTIMENT_TEXT_LENGTH) {
        return trimmed;
    }
    return trimmed.slice(0, MAX_SENTIMENT_TEXT_LENGTH).trim();
}

async function postSentimentEndpoint<TResponse>(
    path: "/predict-sentiment" | "/predict-sentiment/batch",
    payload: unknown,
    validator: (value: unknown) => value is TResponse,
    options: RequestSentimentOptions,
    defaultTimeoutMs: number,
): Promise<{ requestId: string; data: TResponse }> {
    const baseUrl = (options.aiServiceUrl ?? env.aiServiceUrl).trim().replace(/\/+$/, "");
    if (!baseUrl) {
        throw new SentimentPostFailure(new AppError(errors.AI_SERVICE_URL_MISSING), false);
    }

    const requestId = options.requestId ?? crypto.randomUUID();
    const timeoutMs = options.timeoutMs ?? defaultTimeoutMs;
    const fetchImpl = options.fetchImpl ?? fetch;

    const headers: Record<string, string> = {
        "Content-Type": "application/json",
        "X-Request-Id": requestId,
    };

    const apiKey = (options.aiInternalApiKey ?? env.aiInternalApiKey).trim();
    if (apiKey.length > 0) {
        headers["X-API-Key"] = apiKey;
    }

    const url = `${baseUrl}${path}`;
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
                `[AI] Timeout calling ${path} after ${elapsedMs}ms (request_id=${requestId})`,
            );
            throw new SentimentPostFailure(new AppError(errors.AI_SERVICE_TIMEOUT), true);
        }

        console.error(
            `[AI] Network error calling ${path} (request_id=${requestId}):`,
            err instanceof Error ? err.message : String(err),
        );
        throw new SentimentPostFailure(new AppError(errors.AI_SERVICE_UNAVAILABLE), false);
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
            throw new SentimentPostFailure(new AppError(errors.AI_SERVICE_UNAVAILABLE), false);
        }

        if (response.status === 504) {
            console.warn(
                `[AI] Gateway timeout on ${path}: status=504 (request_id=${responseRequestId})`,
            );
            throw new SentimentPostFailure(new AppError(errors.AI_SERVICE_TIMEOUT), true);
        }

        const retryable = response.status === 502 || response.status === 500;
        console.error(
            `[AI] Error response on ${path}: status=${response.status} code=${aiErrorCode ?? "unknown"} (request_id=${responseRequestId})`,
            details ?? "",
        );
        throw new SentimentPostFailure(new AppError(errors.AI_SERVICE_ERROR), retryable);
    }

    if (!validator(parsedBody)) {
        console.error(`[AI] Malformed response on ${path} (request_id=${responseRequestId})`);
        throw new SentimentPostFailure(new AppError(errors.AI_SERVICE_ERROR), false);
    }

    return {
        requestId: responseRequestId,
        data: parsedBody,
    };
}

/**
 * Memanggil POST /predict-sentiment di javara-events-ai (timeout 5 detik)
 * dengan 1x retry otomatis khusus untuk 502/504 sesuai api-contract §2.0d & §2.3.
 */
export async function requestPredictSentiment(
    payload: PredictSentimentRequest,
    options: RequestSentimentOptions = {},
): Promise<{ requestId: string; data: PredictSentimentResponse }> {
    const normalizedText = normalizeSentimentText(payload.text);
    if (normalizedText.length === 0) {
        throw new AppError(errors.VALIDATION_ERROR, [
            { field: "text", reason: "Teks feedback tidak boleh kosong" },
        ]);
    }

    const requestBody: PredictSentimentRequest = {
        text: normalizedText,
        ...(payload.event_id ? { event_id: payload.event_id } : {}),
    };

    const maxRetries = Math.max(0, options.maxRetries ?? SINGLE_SENTIMENT_MAX_RETRIES);
    let lastFailure: SentimentPostFailure | null = null;

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
        try {
            return await postSentimentEndpoint(
                "/predict-sentiment",
                requestBody,
                isValidPredictSentimentResponse,
                options,
                AI_SENTIMENT_TIMEOUT_MS,
            );
        } catch (err) {
            if (!(err instanceof SentimentPostFailure)) {
                throw err;
            }
            lastFailure = err;
            if (!err.retryable || attempt >= maxRetries) {
                throw err.appError;
            }
        }
    }

    throw lastFailure ? lastFailure.appError : new AppError(errors.AI_SERVICE_ERROR);
}

/**
 * Pembungkus aman untuk webhook feedback H+1 (§2.3):
 * Tidak pernah melempar error ke peserta; jika klasifikasi gagal setelah retry,
 * mengembalikan sentiment=null & confidence=null untuk diproses ulang oleh backfill.
 */
export async function classifyFeedbackSentimentSafe(
    input: { text: string; eventId?: string | null },
    options: RequestSentimentOptions = {},
): Promise<SafeSentimentClassification> {
    const requestId = options.requestId ?? crypto.randomUUID();
    const normalizedText = normalizeSentimentText(input.text);
    if (normalizedText.length === 0) {
        return {
            sentiment: null,
            confidence: null,
            modelUsed: null,
            requestId,
            errorCode: ErrorCode.VALIDATION_ERROR,
        };
    }

    try {
        const result = await requestPredictSentiment(
            {
                text: normalizedText,
                event_id: input.eventId ?? undefined,
            },
            {
                ...options,
                requestId,
            },
        );

        return {
            sentiment: result.data.sentiment,
            confidence: result.data.confidence,
            modelUsed: result.data.model_used,
            requestId: result.requestId,
            errorCode: null,
        };
    } catch (err) {
        const errorCode = err instanceof AppError ? err.code : ErrorCode.INTERNAL_SERVER_ERROR;
        console.warn(
            `[Sentiment] Klasifikasi gagal (request_id=${requestId}, code=${errorCode}); feedback tetap disimpan sebagai unclassified.`,
        );
        return {
            sentiment: null,
            confidence: null,
            modelUsed: null,
            requestId,
            errorCode,
        };
    }
}

/**
 * Memanggil POST /predict-sentiment/batch di javara-events-ai (1-100 item, timeout 60 detik).
 */
export async function requestPredictSentimentBatch(
    items: SentimentBatchItem[],
    options: RequestSentimentOptions = {},
): Promise<{ requestId: string; data: SentimentBatchResponse }> {
    if (items.length === 0 || items.length > MAX_SENTIMENT_BATCH_ITEMS) {
        throw new AppError(errors.VALIDATION_ERROR, [
            {
                field: "items",
                reason: `Batch sentimen harus berisi 1 sampai ${MAX_SENTIMENT_BATCH_ITEMS} item`,
            },
        ]);
    }

    const sanitizedItems = items.map((item) => ({
        id: item.id.trim(),
        text: normalizeSentimentText(item.text),
    }));

    if (sanitizedItems.some((item) => item.id.length === 0 || item.text.length === 0)) {
        throw new AppError(errors.VALIDATION_ERROR, [
            {
                field: "items",
                reason: "Setiap item batch wajib memiliki id dan text yang tidak kosong",
            },
        ]);
    }

    const payload: SentimentBatchRequest = { items: sanitizedItems };

    try {
        return await postSentimentEndpoint(
            "/predict-sentiment/batch",
            payload,
            isValidSentimentBatchResponse,
            options,
            AI_SENTIMENT_BATCH_TIMEOUT_MS,
        );
    } catch (err) {
        if (err instanceof SentimentPostFailure) {
            throw err.appError;
        }
        throw err;
    }
}

async function defaultFindFeedbacks(args: {
    where: Prisma.FeedbackWhereInput;
    take?: number;
}): Promise<FeedbackBackfillRecord[]> {
    return prisma.feedback.findMany({
        where: args.where,
        select: {
            id: true,
            feedbackText: true,
        },
        orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
        ...(args.take !== undefined ? { take: args.take } : {}),
    });
}

async function defaultUpdateFeedbackSentiment(args: {
    id: string;
    sentiment: Sentiment;
    confidence: number;
}): Promise<void> {
    await prisma.feedback.update({
        where: { id: args.id },
        data: {
            sentiment: args.sentiment,
            confidence: args.confidence,
        },
    });
}

/**
 * Backfill klasifikasi sentimen ke tabel feedbacks menggunakan POST /predict-sentiment/batch
 * (WBS 4.4.1). Secara bawaan idempoten (hanya memproses sentiment = null); gunakan force=true
 * saat mengganti hasil model lama/mock dengan model produksi terbaru.
 */
export async function backfillFeedbackSentiments(
    options: BackfillSentimentOptions = {},
    deps: BackfillSentimentDeps = {},
): Promise<BackfillSentimentSummary> {
    const findFeedbacks = deps.findFeedbacks ?? defaultFindFeedbacks;
    const updateFeedbackSentiment = deps.updateFeedbackSentiment ?? defaultUpdateFeedbackSentiment;
    const callPredictSentimentBatch =
        deps.callPredictSentimentBatch ?? requestPredictSentimentBatch;

    const batchSize = Math.min(
        MAX_SENTIMENT_BATCH_ITEMS,
        Math.max(1, Math.floor(options.batchSize ?? MAX_SENTIMENT_BATCH_ITEMS)),
    );
    const force = options.force ?? false;
    const dryRun = options.dryRun ?? false;
    const stopOnError = options.stopOnError ?? false;

    const where: Prisma.FeedbackWhereInput = {};
    if (!force) {
        where.sentiment = null;
    }
    if (options.eventId) {
        where.eventId = options.eventId;
    }

    const records = await findFeedbacks({
        where,
        ...(options.limit !== undefined ? { take: options.limit } : {}),
    });

    const validItems: SentimentBatchItem[] = [];
    let skippedEmpty = 0;

    for (const record of records) {
        const text = normalizeSentimentText(record.feedbackText);
        if (text.length === 0) {
            skippedEmpty += 1;
            continue;
        }
        validItems.push({ id: record.id, text });
    }

    if (dryRun) {
        return {
            totalMatched: records.length,
            processed: 0,
            updated: 0,
            skippedEmpty,
            batchesRun: 0,
            failedBatches: 0,
            failedItemIds: [],
            modelUsed: null,
            dryRun: true,
        };
    }

    let processed = 0;
    let updated = 0;
    let batchesRun = 0;
    let failedBatches = 0;
    const failedItemIds: string[] = [];
    let modelUsed: string | null = null;

    for (let offset = 0; offset < validItems.length; offset += batchSize) {
        const chunk = validItems.slice(offset, offset + batchSize);
        batchesRun += 1;

        try {
            const { data } = await callPredictSentimentBatch(chunk, deps.requestOptions);
            modelUsed = data.model_used;
            processed += chunk.length;

            const resultById = new Map<string, SentimentBatchItemResult>();
            for (const itemResult of data.results) {
                resultById.set(itemResult.id, itemResult);
            }

            for (const item of chunk) {
                const matched = resultById.get(item.id);
                if (!matched) {
                    failedItemIds.push(item.id);
                    continue;
                }

                await updateFeedbackSentiment({
                    id: item.id,
                    sentiment: matched.sentiment,
                    confidence: matched.confidence,
                });
                updated += 1;
            }
        } catch (err) {
            failedBatches += 1;
            for (const item of chunk) {
                failedItemIds.push(item.id);
            }
            console.error(
                `[Sentiment Backfill] Batch #${batchesRun} (${chunk.length} item) gagal:`,
                err instanceof Error ? err.message : String(err),
            );
            if (stopOnError) {
                throw err;
            }
        }
    }

    return {
        totalMatched: records.length,
        processed,
        updated,
        skippedEmpty,
        batchesRun,
        failedBatches,
        failedItemIds,
        modelUsed,
        dryRun: false,
    };
}

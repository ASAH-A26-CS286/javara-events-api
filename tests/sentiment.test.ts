import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { parseBackfillCliArgs } from "../prisma/backfill-sentiment";
import { Sentiment } from "../src/constants/enums";
import { AppError, ErrorCode } from "../src/constants/errors";
import {
    MAX_SENTIMENT_BATCH_ITEMS,
    MAX_SENTIMENT_TEXT_LENGTH,
    backfillFeedbackSentiments,
    classifyFeedbackSentimentSafe,
    normalizeSentimentText,
    requestPredictSentiment,
    requestPredictSentimentBatch,
} from "../src/services/sentiment.service";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-sentiment-tests";

function createJsonResponse(body: unknown, status = 200, requestId = "req-test-1"): Response {
    return new Response(JSON.stringify(body), {
        status,
        headers: {
            "Content-Type": "application/json",
            "x-request-id": requestId,
        },
    });
}

void describe("normalizeSentimentText", () => {
    void it("trims whitespace and clamps text to 1000 characters", () => {
        assert.equal(normalizeSentimentText("  Acaranya seru!  "), "Acaranya seru!");
        const longText = "a".repeat(MAX_SENTIMENT_TEXT_LENGTH + 250);
        assert.equal(normalizeSentimentText(longText).length, MAX_SENTIMENT_TEXT_LENGTH);
    });
});

void describe("requestPredictSentiment (api-contract §2.0d & §2.3)", () => {
    void it("sends X-API-Key & X-Request-Id and returns parsed sentiment", async () => {
        let capturedUrl = "";
        let capturedHeaders: Record<string, string> = {};
        let capturedBody = "";

        const fetchImpl: typeof fetch = async (input, init) => {
            capturedUrl =
                typeof input === "string"
                    ? input
                    : input instanceof URL
                      ? input.toString()
                      : input.url;
            capturedHeaders = (init?.headers as Record<string, string>) ?? {};
            capturedBody = typeof init?.body === "string" ? init.body : "";
            return createJsonResponse(
                {
                    sentiment: "positive",
                    confidence: 0.94,
                    model_used: "tfidf-logreg-sentiment-v1",
                },
                200,
                "req-abc",
            );
        };

        const res = await requestPredictSentiment(
            { text: "  Workshopnya seru banget!  ", event_id: "evt-001" },
            {
                aiServiceUrl: "https://ai.example.test/",
                aiInternalApiKey: "secret-key",
                requestId: "req-abc",
                fetchImpl,
            },
        );

        assert.equal(capturedUrl, "https://ai.example.test/predict-sentiment");
        assert.equal(capturedHeaders["X-API-Key"], "secret-key");
        assert.equal(capturedHeaders["X-Request-Id"], "req-abc");
        assert.deepEqual(JSON.parse(capturedBody), {
            text: "Workshopnya seru banget!",
            event_id: "evt-001",
        });
        assert.deepEqual(res, {
            requestId: "req-abc",
            data: {
                sentiment: Sentiment.positive,
                confidence: 0.94,
                model_used: "tfidf-logreg-sentiment-v1",
            },
        });
    });

    void it("retries once on 504 timeout or 502 error and succeeds on second attempt", async () => {
        let attempts = 0;
        const fetchImpl: typeof fetch = async () => {
            attempts += 1;
            if (attempts === 1) {
                const err = new Error("Request timed out");
                err.name = "TimeoutError";
                throw err;
            }
            return createJsonResponse({
                sentiment: "negative",
                confidence: 0.87,
                model_used: "tfidf-logreg-sentiment-v1",
            });
        };

        const res = await requestPredictSentiment(
            { text: "Ruangan agak panas" },
            {
                aiServiceUrl: "https://ai.example.test",
                fetchImpl,
            },
        );

        assert.equal(attempts, 2);
        assert.equal(res.data.sentiment, Sentiment.negative);
    });

    void it("does not retry on 401/422/503 and maps error codes per §5.2", async () => {
        let attempts503 = 0;
        await assert.rejects(
            () =>
                requestPredictSentiment(
                    { text: "Test 503" },
                    {
                        aiServiceUrl: "https://ai.example.test",
                        fetchImpl: async () => {
                            attempts503 += 1;
                            return createJsonResponse(
                                { error: { code: "MODEL_NOT_READY", message: "Loading" } },
                                503,
                            );
                        },
                    },
                ),
            (err: unknown) => {
                assert.ok(err instanceof AppError);
                assert.equal(err.statusCode, 503);
                assert.equal(err.code, ErrorCode.AI_SERVICE_UNAVAILABLE);
                return true;
            },
        );
        assert.equal(attempts503, 1);

        let attempts422 = 0;
        await assert.rejects(
            () =>
                requestPredictSentiment(
                    { text: "Test 422" },
                    {
                        aiServiceUrl: "https://ai.example.test",
                        fetchImpl: async () => {
                            attempts422 += 1;
                            return createJsonResponse(
                                { error: { code: "VALIDATION_ERROR", message: "Invalid" } },
                                422,
                            );
                        },
                    },
                ),
            (err: unknown) => {
                assert.ok(err instanceof AppError);
                assert.equal(err.statusCode, 502);
                assert.equal(err.code, ErrorCode.AI_SERVICE_ERROR);
                return true;
            },
        );
        assert.equal(attempts422, 1);
    });
});

void describe("classifyFeedbackSentimentSafe", () => {
    void it("never throws and falls back to null sentiment & confidence after retry exhaustion", async () => {
        let attempts = 0;
        const res = await classifyFeedbackSentimentSafe(
            { text: "Bagus sekali acaranya", eventId: "evt-1" },
            {
                aiServiceUrl: "https://ai.example.test",
                requestId: "req-fail-1",
                fetchImpl: async () => {
                    attempts += 1;
                    return createJsonResponse(
                        { error: { code: "INTERNAL_SERVER_ERROR", message: "Boom" } },
                        502,
                    );
                },
            },
        );

        assert.equal(attempts, 2);
        assert.deepEqual(res, {
            sentiment: null,
            confidence: null,
            modelUsed: null,
            requestId: "req-fail-1",
            errorCode: ErrorCode.AI_SERVICE_ERROR,
        });
    });
});

void describe("requestPredictSentimentBatch and backfillFeedbackSentiments", () => {
    void it("rejects empty or >100 item batches before calling AI", async () => {
        const tooMany = Array.from({ length: MAX_SENTIMENT_BATCH_ITEMS + 1 }, (_, idx) => ({
            id: `fb-${idx}`,
            text: "Bagus",
        }));

        await assert.rejects(
            () => requestPredictSentimentBatch([], { aiServiceUrl: "https://ai.example.test" }),
            (err: unknown) => err instanceof AppError && err.statusCode === 422,
        );
        await assert.rejects(
            () =>
                requestPredictSentimentBatch(tooMany, { aiServiceUrl: "https://ai.example.test" }),
            (err: unknown) => err instanceof AppError && err.statusCode === 422,
        );
    });

    void it("chunks feedbacks into <=100 item batches, skips empty texts, and updates DB idempotently", async () => {
        const records = Array.from({ length: 105 }, (_, idx) => ({
            id: `fb-${idx + 1}`,
            feedbackText: idx === 104 ? "   " : `Ulasan peserta ke-${idx + 1}`,
        }));

        let capturedWhere: Prisma.FeedbackWhereInput | undefined;
        const batchSizes: number[] = [];
        const updatedRows: Array<{ id: string; sentiment: Sentiment; confidence: number }> = [];

        const summary = await backfillFeedbackSentiments(
            { eventId: "evt-seed" },
            {
                findFeedbacks: async ({ where }) => {
                    capturedWhere = where;
                    return records;
                },
                callPredictSentimentBatch: async (items) => {
                    batchSizes.push(items.length);
                    return {
                        requestId: "req-batch",
                        data: {
                            model_used: "tfidf-logreg-sentiment-v1",
                            results: items.map((item, idx) => ({
                                id: item.id,
                                sentiment: idx % 2 === 0 ? Sentiment.positive : Sentiment.negative,
                                confidence: 0.91,
                            })),
                        },
                    };
                },
                updateFeedbackSentiment: async (entry) => {
                    updatedRows.push(entry);
                },
            },
        );

        assert.deepEqual(capturedWhere, { sentiment: null, eventId: "evt-seed" });
        assert.deepEqual(batchSizes, [100, 4]);
        assert.equal(updatedRows.length, 104);
        assert.deepEqual(summary, {
            totalMatched: 105,
            processed: 104,
            updated: 104,
            skippedEmpty: 1,
            batchesRun: 2,
            failedBatches: 0,
            failedItemIds: [],
            modelUsed: "tfidf-logreg-sentiment-v1",
            dryRun: false,
        });
    });

    void it("supports force=true, dryRun=true, and continues on partial batch failure", async () => {
        let capturedWhere: Prisma.FeedbackWhereInput | undefined;
        let calledAi = false;

        const drySummary = await backfillFeedbackSentiments(
            { force: true, dryRun: true },
            {
                findFeedbacks: async ({ where }) => {
                    capturedWhere = where;
                    return [{ id: "fb-1", feedbackText: "Mantap!" }];
                },
                callPredictSentimentBatch: async () => {
                    calledAi = true;
                    throw new Error("Should not call AI in dry-run");
                },
            },
        );

        assert.deepEqual(capturedWhere, {});
        assert.equal(calledAi, false);
        assert.equal(drySummary.totalMatched, 1);
        assert.equal(drySummary.updated, 0);
        assert.equal(drySummary.dryRun, true);

        let batchIndex = 0;
        const updatedIds: string[] = [];
        const partialSummary = await backfillFeedbackSentiments(
            { batchSize: 2 },
            {
                findFeedbacks: async () => [
                    { id: "fb-1", feedbackText: "Bagus" },
                    { id: "fb-2", feedbackText: "Keren" },
                    { id: "fb-3", feedbackText: "Kurang" },
                ],
                callPredictSentimentBatch: async (items) => {
                    batchIndex += 1;
                    if (batchIndex === 1) {
                        throw new AppError({
                            code: ErrorCode.AI_SERVICE_TIMEOUT,
                            status: 504,
                            message: "Timeout",
                        });
                    }
                    return {
                        requestId: "req-2",
                        data: {
                            model_used: "mock",
                            results: items.map((item) => ({
                                id: item.id,
                                sentiment: Sentiment.negative,
                                confidence: 0.8,
                            })),
                        },
                    };
                },
                updateFeedbackSentiment: async ({ id }) => {
                    updatedIds.push(id);
                },
            },
        );

        assert.equal(partialSummary.failedBatches, 1);
        assert.deepEqual(partialSummary.failedItemIds, ["fb-1", "fb-2"]);
        assert.deepEqual(updatedIds, ["fb-3"]);
        assert.equal(partialSummary.updated, 1);
    });
});

void describe("parseBackfillCliArgs", () => {
    void it("parses flags and validates numeric bounds", () => {
        assert.deepEqual(
            parseBackfillCliArgs([
                "--force",
                "--dry-run",
                "--event-id=evt-1",
                "--limit=250",
                "--batch-size=50",
            ]),
            {
                force: true,
                dryRun: true,
                eventId: "evt-1",
                limit: 250,
                batchSize: 50,
            },
        );

        assert.throws(() => parseBackfillCliArgs(["--batch-size=101"]), {
            message: /--batch-size/,
        });
        assert.throws(() => parseBackfillCliArgs(["--limit=0"]), {
            message: /--limit/,
        });
        assert.throws(() => parseBackfillCliArgs(["--unknown"]), {
            message: /Argumen tidak dikenal/,
        });
    });
});

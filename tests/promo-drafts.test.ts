import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { Prisma, PromoDraft } from "@prisma/client";
import { ImageStatus, LocationType } from "../src/constants/enums";
import { AppError, ErrorCode, errors } from "../src/constants/errors";
import { openApiSpec } from "../src/docs/openapi";
import {
    MAX_PROMO_IMAGE_BYTES,
    parsePngDimensions,
    PROMO_IMAGE_MIME_TYPE,
    validatePromoPngForRatio,
} from "../src/lib/storage";
import {
    generatePromoDraftForEvent,
    getPromoDraftDownloadUrl,
    getWibDayRangeUtc,
    listPromoDraftsByEvent,
    PromoDraftDeps,
    PromoEventRecord,
    retryPromoDraftImages,
    updatePromoDraftCaption,
} from "../src/services/promo-draft.service";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-promo-drafts";

function makeMinimalPng(width: number, height: number): Buffer {
    const buf = Buffer.alloc(33);
    // PNG signature
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0);
    // IHDR chunk length (13)
    buf.writeUInt32BE(13, 8);
    // IHDR chunk type
    buf.write("IHDR", 12, 4, "ascii");
    buf.writeUInt32BE(width, 16);
    buf.writeUInt32BE(height, 20);
    // Bit depth=8, color type=6 (RGBA)
    buf[24] = 8;
    buf[25] = 6;
    return buf;
}

const PNG_4X5_BASE64 = makeMinimalPng(1080, 1350).toString("base64");
const PNG_9X16_BASE64 = makeMinimalPng(1080, 1920).toString("base64");
const PNG_WRONG_DIM_BASE64 = makeMinimalPng(512, 512).toString("base64");

const sampleEvent: PromoEventRecord = {
    id: "evt_001",
    title: "Workshop Fermentasi Rempah Nusantara",
    theme: "workshop_tasting",
    description: "Sesi praktik fermentasi bahan lokal.",
    scheduledAt: new Date("2026-12-12T03:00:00.000Z"),
    locationType: LocationType.javara_store_kemang,
    locationName: "Javara Store Kemang",
    collaborator: "Komunitas Pangan Lokal",
    targetParticipants: 30,
};

function makeDraftRecord(overrides: Partial<PromoDraft> = {}): PromoDraft {
    const now = new Date("2026-12-09T02:00:00.000Z");
    return {
        id: "drf_001",
        eventId: sampleEvent.id,
        eventSnapshot: { id: sampleEvent.id, title: sampleEvent.title },
        attempt: 1,
        captionOriginal: "Caption asli dari AI",
        caption: "Caption asli dari AI",
        captionModelUsed: "gemini-2.5-flash",
        captionFallbackUsed: false,
        captionLatencyMs: 1200,
        image4x5Path: "drafts/evt_001/drf_001-4x5.png",
        image4x5Status: ImageStatus.success,
        image4x5ErrorCode: null,
        image4x5ModelUsed: "gemini-2.5-flash-image",
        image4x5FallbackUsed: false,
        image9x16Path: "drafts/evt_001/drf_001-9x16.png",
        image9x16Status: ImageStatus.success,
        image9x16ErrorCode: null,
        image9x16ModelUsed: "default-background",
        image9x16FallbackUsed: true,
        imageLatencyMs: 4200,
        imageRetryCount: 0,
        requestId: "req_001",
        createdBy: "adm_001",
        createdAt: now,
        updatedAt: now,
        ...overrides,
    };
}

function makeDeps(overrides: Partial<PromoDraftDeps> = {}): PromoDraftDeps {
    let idSeq = 0;
    return {
        findEventById: async (id) => (id === sampleEvent.id ? sampleEvent : null),
        countDraftsInRange: async () => 0,
        findLatestDraftAttempt: async () => 0,
        createDraft: async (data: Prisma.PromoDraftUncheckedCreateInput) =>
            makeDraftRecord({
                id: data.id ?? "drf_generated",
                eventId: data.eventId,
                attempt: data.attempt ?? 1,
                captionOriginal: data.captionOriginal,
                caption: data.caption,
                captionModelUsed: data.captionModelUsed,
                captionFallbackUsed: data.captionFallbackUsed ?? false,
                captionLatencyMs: data.captionLatencyMs ?? null,
                image4x5Path: data.image4x5Path ?? null,
                image4x5Status: data.image4x5Status ?? ImageStatus.pending,
                image4x5ErrorCode: data.image4x5ErrorCode ?? null,
                image4x5ModelUsed: data.image4x5ModelUsed ?? null,
                image4x5FallbackUsed: data.image4x5FallbackUsed ?? false,
                image9x16Path: data.image9x16Path ?? null,
                image9x16Status: data.image9x16Status ?? ImageStatus.pending,
                image9x16ErrorCode: data.image9x16ErrorCode ?? null,
                image9x16ModelUsed: data.image9x16ModelUsed ?? null,
                image9x16FallbackUsed: data.image9x16FallbackUsed ?? false,
                imageLatencyMs: data.imageLatencyMs ?? null,
                imageRetryCount: data.imageRetryCount ?? 0,
                requestId: data.requestId ?? null,
                createdBy: data.createdBy ?? null,
            }),
        countDraftsByEvent: async () => 0,
        listDraftsByEvent: async () => [],
        findDraftById: async () => null,
        updateDraft: async (id, data) =>
            makeDraftRecord({
                id,
                caption: typeof data.caption === "string" ? data.caption : "Caption asli dari AI",
                imageRetryCount:
                    typeof data.imageRetryCount === "number" ? data.imageRetryCount : 0,
                image4x5Path:
                    data.image4x5Path !== undefined
                        ? (data.image4x5Path as string | null)
                        : "drafts/evt_001/drf_001-4x5.png",
                image4x5Status:
                    (data.image4x5Status as ImageStatus | undefined) ?? ImageStatus.success,
                image4x5ErrorCode:
                    data.image4x5ErrorCode !== undefined
                        ? (data.image4x5ErrorCode as string | null)
                        : null,
                image9x16Path:
                    data.image9x16Path !== undefined
                        ? (data.image9x16Path as string | null)
                        : "drafts/evt_001/drf_001-9x16.png",
                image9x16Status:
                    (data.image9x16Status as ImageStatus | undefined) ?? ImageStatus.success,
                image9x16ErrorCode:
                    data.image9x16ErrorCode !== undefined
                        ? (data.image9x16ErrorCode as string | null)
                        : null,
            }),
        callGenerateCaption: async (_payload, reqId) => ({
            requestId: reqId,
            data: {
                caption: "Yuk ikuti Workshop Fermentasi Rempah Nusantara!",
                model_used: "gemini-2.5-flash",
                fallback_used: false,
                disclaimer: "Draft AI — wajib ditinjau",
                latency_ms: 1400,
            },
        }),
        callGenerateImage: async (payload, reqId) => ({
            requestId: reqId,
            data: {
                images: payload.ratios.map((ratio) => ({
                    ratio,
                    status: "success" as const,
                    mime_type: "image/png" as const,
                    width: 1080,
                    height: ratio === "4:5" ? 1350 : 1920,
                    image_base64: ratio === "4:5" ? PNG_4X5_BASE64 : PNG_9X16_BASE64,
                    model_used: "gemini-2.5-flash-image",
                    fallback_used: false,
                    error: null,
                })),
                disclaimer: "Draft AI — wajib ditinjau",
                latency_ms: 5200,
            },
        }),
        uploadImage: async (path) => path,
        signImageReadUrl: async (path) => ({
            url: `https://storage.googleapis.com/javara-events-content/${path}?X-Goog-Signature=sig`,
            expiresAt: "2026-12-09T02:15:00.000Z",
        }),
        now: () => new Date("2026-12-09T02:00:00.000Z"),
        generateId: () => `gen_id_${++idSeq}`,
        ...overrides,
    };
}

void describe("storage PNG validation helpers (WBS 4.5.5)", () => {
    void it("reads PNG IHDR dimensions and validates exact 4:5 and 9:16 sizes", () => {
        const png4x5 = makeMinimalPng(1080, 1350);
        const png9x16 = makeMinimalPng(1080, 1920);

        assert.deepEqual(parsePngDimensions(png4x5), { width: 1080, height: 1350 });
        assert.deepEqual(validatePromoPngForRatio(png4x5, PROMO_IMAGE_MIME_TYPE, "4:5"), {
            width: 1080,
            height: 1350,
        });
        assert.deepEqual(validatePromoPngForRatio(png9x16, PROMO_IMAGE_MIME_TYPE, "9:16"), {
            width: 1080,
            height: 1920,
        });

        assert.throws(() => validatePromoPngForRatio(png4x5, PROMO_IMAGE_MIME_TYPE, "9:16"), {
            message: /1080x1920/,
        });
        assert.throws(() => validatePromoPngForRatio(png4x5, "image/jpeg", "4:5"), {
            message: /image\/png/,
        });
        assert.throws(
            () => validatePromoPngForRatio(Buffer.from("not-a-png"), PROMO_IMAGE_MIME_TYPE, "4:5"),
            { message: /bukan PNG/ },
        );

        const oversized = Buffer.alloc(MAX_PROMO_IMAGE_BYTES + 1);
        png4x5.copy(oversized, 0);
        assert.throws(() => validatePromoPngForRatio(oversized, PROMO_IMAGE_MIME_TYPE, "4:5"), {
            message: /melebihi batas/,
        });
    });
});

void describe("getWibDayRangeUtc", () => {
    void it("computes exact UTC window for WIB (UTC+7) day boundaries", () => {
        const morningWib = getWibDayRangeUtc(new Date("2026-12-09T01:00:00.000Z")); // 08:00 WIB
        assert.equal(morningWib.start.toISOString(), "2026-12-08T17:00:00.000Z");
        assert.equal(morningWib.end.toISOString(), "2026-12-09T17:00:00.000Z");

        const earlyNextDayWib = getWibDayRangeUtc(new Date("2026-12-09T18:00:00.000Z")); // 01:00 WIB Dec 10
        assert.equal(earlyNextDayWib.start.toISOString(), "2026-12-09T17:00:00.000Z");
        assert.equal(earlyNextDayWib.end.toISOString(), "2026-12-10T17:00:00.000Z");
    });
});

void describe("generatePromoDraftForEvent (WBS 4.4.3, 4.4.4, 4.5.2-4.5.5)", () => {
    void it("generates caption & 4:5/9:16 images in parallel, uploads to GCS, saves draft, and returns signed URLs", async () => {
        const uploadedPaths: string[] = [];
        let savedInput: Prisma.PromoDraftUncheckedCreateInput | null = null;

        const deps = makeDeps({
            findLatestDraftAttempt: async () => 1,
            uploadImage: async (path) => {
                uploadedPaths.push(path);
                return path;
            },
            createDraft: async (data) => {
                savedInput = data;
                return makeDeps().createDraft(data);
            },
        });

        const result = await generatePromoDraftForEvent(sampleEvent.id, "adm_123", deps);

        assert.equal(result.attempt, 2);
        assert.equal(result.caption, "Yuk ikuti Workshop Fermentasi Rempah Nusantara!");
        assert.equal(result.disclaimer, "Draft AI — wajib ditinjau");
        assert.equal(uploadedPaths.length, 2);
        assert.equal(uploadedPaths[0], `drafts/${sampleEvent.id}/gen_id_2-4x5.png`);
        assert.equal(uploadedPaths[1], `drafts/${sampleEvent.id}/gen_id_2-9x16.png`);
        assert.equal(result.images[0].status, ImageStatus.success);
        assert.equal(result.images[1].status, ImageStatus.success);
        assert.ok(result.images[0].signed_url?.includes("gen_id_2-4x5.png"));
        assert.ok(result.images[1].signed_url?.includes("gen_id_2-9x16.png"));
        assert.equal(
            (savedInput as Prisma.PromoDraftUncheckedCreateInput | null)?.createdBy,
            "adm_123",
        );
    });

    void it("rejects with 429 GENERATE_LIMIT_EXCEEDED when daily WIB limit (10) is reached", async () => {
        let aiCalled = false;
        const deps = makeDeps({
            countDraftsInRange: async () => 10,
            callGenerateCaption: async () => {
                aiCalled = true;
                throw new Error("should not be called");
            },
        });

        await assert.rejects(
            () => generatePromoDraftForEvent(sampleEvent.id, "adm_123", deps),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 429 &&
                err.code === ErrorCode.GENERATE_LIMIT_EXCEEDED,
        );
        assert.equal(aiCalled, false);
    });

    void it("does not persist draft or upload images if /generate-caption fails", async () => {
        let created = false;
        let uploaded = false;
        const deps = makeDeps({
            callGenerateCaption: async () => {
                throw new AppError(errors.AI_SERVICE_TIMEOUT);
            },
            uploadImage: async (p) => {
                uploaded = true;
                return p;
            },
            createDraft: async (data) => {
                created = true;
                return makeDeps().createDraft(data);
            },
        });

        await assert.rejects(
            () => generatePromoDraftForEvent(sampleEvent.id, "adm_123", deps),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 504 &&
                err.code === ErrorCode.AI_SERVICE_TIMEOUT,
        );
        assert.equal(created, false);
        assert.equal(uploaded, false);
    });

    void it("keeps caption and marks individual ratio failed on UPLOAD_FAILED or INVALID_IMAGE", async () => {
        const deps = makeDeps({
            callGenerateImage: async (_payload, reqId) => ({
                requestId: reqId,
                data: {
                    images: [
                        {
                            ratio: "4:5",
                            status: "success",
                            mime_type: "image/png",
                            width: 1080,
                            height: 1350,
                            image_base64: PNG_4X5_BASE64,
                            model_used: "gemini-2.5-flash-image",
                            fallback_used: false,
                            error: null,
                        },
                        {
                            ratio: "9:16",
                            status: "success",
                            mime_type: "image/png",
                            width: 1080,
                            height: 1920,
                            image_base64: PNG_WRONG_DIM_BASE64,
                            model_used: "gemini-2.5-flash-image",
                            fallback_used: false,
                            error: null,
                        },
                    ],
                    disclaimer: "Draft AI — wajib ditinjau",
                    latency_ms: 4100,
                },
            }),
            uploadImage: async (path) => {
                if (path.endsWith("-4x5.png")) {
                    throw new Error("Simulated GCS failure");
                }
                return path;
            },
        });

        const result = await generatePromoDraftForEvent(sampleEvent.id, "adm_123", deps);

        assert.equal(result.caption, "Yuk ikuti Workshop Fermentasi Rempah Nusantara!");
        assert.equal(result.images[0].status, ImageStatus.failed);
        assert.equal(result.images[0].error_code, "UPLOAD_FAILED");
        assert.equal(result.images[0].signed_url, null);
        assert.equal(result.images[1].status, ImageStatus.failed);
        assert.equal(result.images[1].error_code, "INVALID_IMAGE");
        assert.equal(result.images[1].signed_url, null);
    });

    void it("keeps caption and marks both ratios AI_SERVICE_TIMEOUT when /generate-image times out", async () => {
        const deps = makeDeps({
            callGenerateImage: async () => {
                throw new AppError(errors.AI_SERVICE_TIMEOUT);
            },
        });

        const result = await generatePromoDraftForEvent(sampleEvent.id, "adm_123", deps);

        assert.equal(result.images[0].status, ImageStatus.failed);
        assert.equal(result.images[0].error_code, "AI_SERVICE_TIMEOUT");
        assert.equal(result.images[1].status, ImageStatus.failed);
        assert.equal(result.images[1].error_code, "AI_SERVICE_TIMEOUT");
    });
});

void describe("list, edit caption, download signed URL, and retry-image", () => {
    void it("lists history with fresh signed URLs and edits caption while preserving caption_original", async () => {
        const existing = makeDraftRecord({ captionOriginal: "Asli AI", caption: "Asli AI" });
        const deps = makeDeps({
            countDraftsByEvent: async () => 1,
            listDraftsByEvent: async () => [existing],
            findDraftById: async (id) => (id === existing.id ? existing : null),
            updateDraft: async (_id, data) =>
                makeDraftRecord({
                    captionOriginal: existing.captionOriginal,
                    caption: typeof data.caption === "string" ? data.caption : existing.caption,
                }),
        });

        const history = await listPromoDraftsByEvent(sampleEvent.id, { page: 1, limit: 20 }, deps);
        assert.equal(history.items.length, 1);
        assert.deepEqual(history.pagination, {
            page: 1,
            limit: 20,
            total_items: 1,
            total_pages: 1,
        });
        assert.ok(history.items[0].images[0].signed_url?.includes("drf_001-4x5.png"));

        const updated = await updatePromoDraftCaption(existing.id, "  Caption baru admin  ", deps);
        assert.equal(updated.caption, "Caption baru admin");
        assert.equal(updated.caption_original, "Asli AI");
    });

    void it("generates fresh download signed URL for success ratio and rejects failed ratio with 404", async () => {
        const partialDraft = makeDraftRecord({
            image9x16Path: null,
            image9x16Status: ImageStatus.failed,
            image9x16ErrorCode: "UPLOAD_FAILED",
        });
        const deps = makeDeps({
            findDraftById: async () => partialDraft,
        });

        const dl = await getPromoDraftDownloadUrl(partialDraft.id, "4:5", deps);
        assert.equal(dl.ratio, "4:5");
        assert.equal(dl.object_path, "drafts/evt_001/drf_001-4x5.png");
        assert.ok(dl.signed_url.includes("X-Goog-Signature"));

        await assert.rejects(
            () => getPromoDraftDownloadUrl(partialDraft.id, "9:16", deps),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 404 &&
                err.code === ErrorCode.NOT_FOUND,
        );
    });

    void it("retries only failed ratio on the same draft, enforces 422 on success ratio and 429 after 3 retries", async () => {
        const partialDraft = makeDraftRecord({
            image4x5Status: ImageStatus.success,
            image4x5Path: "drafts/evt_001/drf_001-4x5.png",
            image9x16Status: ImageStatus.failed,
            image9x16Path: null,
            image9x16ErrorCode: "UPLOAD_FAILED",
            imageRetryCount: 1,
        });

        let requestedRatios: string[] = [];
        const deps = makeDeps({
            findDraftById: async () => partialDraft,
            callGenerateImage: async (payload, reqId) => {
                requestedRatios = payload.ratios;
                return makeDeps().callGenerateImage(payload, reqId);
            },
        });

        // Omit ratios -> retries only failed 9:16
        const retried = await retryPromoDraftImages(partialDraft.id, undefined, deps);
        assert.deepEqual(requestedRatios, ["9:16"]);
        assert.equal(retried.image_retry_count, 2);
        assert.equal(retried.images[0].status, ImageStatus.success);
        assert.equal(retried.images[1].status, ImageStatus.success);

        // Retrying an already-success ratio -> 422
        await assert.rejects(
            () => retryPromoDraftImages(partialDraft.id, ["4:5"], deps),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 422 &&
                err.code === ErrorCode.VALIDATION_ERROR,
        );

        // Retry count already 3 -> 429 GENERATE_LIMIT_EXCEEDED
        const maxedDraft = makeDraftRecord({
            image9x16Status: ImageStatus.failed,
            image9x16Path: null,
            imageRetryCount: 3,
        });
        await assert.rejects(
            () =>
                retryPromoDraftImages(
                    maxedDraft.id,
                    ["9:16"],
                    makeDeps({ findDraftById: async () => maxedDraft }),
                ),
            (err: unknown) =>
                err instanceof AppError &&
                err.statusCode === 429 &&
                err.code === ErrorCode.GENERATE_LIMIT_EXCEEDED,
        );
    });
});

void describe("promo-draft HTTP routes auth, validation, and OpenAPI documentation", () => {
    let server: http.Server;
    let baseUrl: string;
    let adminToken: string;

    before(async () => {
        const [{ createApp }, { signAdminToken }] = await Promise.all([
            import("../src/app"),
            import("../src/services/auth.service"),
        ]);

        server = http.createServer(createApp());
        await new Promise<void>((resolve) => {
            server.listen(0, "127.0.0.1", () => resolve());
        });

        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        adminToken = signAdminToken({
            id: "00000000-0000-4000-8000-000000000001",
            email: "admin@javara.co.id",
            name: "Admin Javara",
        }).token;
    });

    after(async () => {
        await new Promise<void>((resolve, reject) => {
            server.close((err) => (err ? reject(err) : resolve()));
        });
    });

    void it("rejects all 5 promo-draft endpoints with 401 when Authorization header is absent", async () => {
        const routes: Array<{ method: string; path: string; body?: unknown }> = [
            { method: "GET", path: "/api/v1/events/evt-1/promo-drafts" },
            { method: "POST", path: "/api/v1/events/evt-1/promo-drafts/generate", body: {} },
            { method: "PATCH", path: "/api/v1/promo-drafts/drf-1", body: { caption: "test" } },
            { method: "GET", path: "/api/v1/promo-drafts/drf-1/download?ratio=4:5" },
            { method: "POST", path: "/api/v1/promo-drafts/drf-1/retry-image", body: {} },
        ];

        for (const route of routes) {
            const res = await fetch(`${baseUrl}${route.path}`, {
                method: route.method,
                headers: route.body ? { "Content-Type": "application/json" } : undefined,
                body: route.body ? JSON.stringify(route.body) : undefined,
            });
            assert.equal(res.status, 401, `${route.method} ${route.path} should return 401`);
        }
    });

    void it("validates empty caption (422) and invalid download ratio (422) with valid admin token", async () => {
        const emptyCaptionRes = await fetch(`${baseUrl}/api/v1/promo-drafts/drf-1`, {
            method: "PATCH",
            headers: {
                Authorization: `Bearer ${adminToken}`,
                "Content-Type": "application/json",
            },
            body: JSON.stringify({ caption: "   " }),
        });
        assert.equal(emptyCaptionRes.status, 422);

        const badRatioRes = await fetch(
            `${baseUrl}/api/v1/promo-drafts/drf-1/download?ratio=16:9`,
            {
                headers: { Authorization: `Bearer ${adminToken}` },
            },
        );
        assert.equal(badRatioRes.status, 422);
    });

    void it("documents all 5 promo-draft endpoints in OpenAPI paths", () => {
        const paths = openApiSpec.paths as Record<string, unknown>;
        assert.ok(paths["/events/{eventId}/promo-drafts"]);
        assert.ok(paths["/events/{eventId}/promo-drafts/generate"]);
        assert.ok(paths["/promo-drafts/{draftId}"]);
        assert.ok(paths["/promo-drafts/{draftId}/download"]);
        assert.ok(paths["/promo-drafts/{draftId}/retry-image"]);
    });
});

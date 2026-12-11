import type { JsonObject } from "swagger-ui-express";
import { EVENT_STATUSES, IMAGE_RATIOS, IMAGE_STATUSES, LOCATION_TYPES } from "../constants/enums";
import { ErrorCode } from "../constants/errors";

const ERROR_CODES = Object.values(ErrorCode);

const adminSecurity = [{ BearerAuth: [] }];

const errorResponse = (description: string) => ({
    description,
    content: {
        "application/json": {
            schema: { $ref: "#/components/schemas/ErrorResponse" },
        },
    },
});

const successResponse = (description: string, dataSchema: JsonObject) => ({
    description,
    content: {
        "application/json": {
            schema: {
                type: "object",
                required: ["success", "message", "data", "meta"],
                properties: {
                    success: { type: "boolean", example: true },
                    message: { type: "string" },
                    data: dataSchema,
                    meta: { $ref: "#/components/schemas/ResponseMeta" },
                },
            },
        },
    },
});

export const openApiSpec: JsonObject = {
    openapi: "3.0.3",
    info: {
        title: "Javara Events API",
        version: "1.0.0",
        description:
            "Dokumentasi REST API untuk Prototype Event Management & AI-Powered Promotional Content Javara. Endpoint dengan ikon gembok merupakan endpoint khusus admin dan memerlukan header `Authorization: Bearer <access_token>` dari `POST /api/v1/auth/login`.",
    },
    servers: [
        {
            url: "/api/v1",
            description: "Server aktif saat ini",
        },
    ],
    tags: [
        { name: "Health", description: "Pemeriksaan status layanan API" },
        { name: "Auth", description: "Autentikasi dan profil sesi admin" },
        { name: "Events", description: "Pengelolaan data event Javara" },
        { name: "Registrations", description: "Pendaftaran peserta event" },
        { name: "Attendances", description: "Pencatatan kehadiran peserta event" },
        {
            name: "AI Generator",
            description: "Penghubung pembuatan caption & gambar promosi ke AI service",
        },
        {
            name: "Promo Drafts",
            description:
                "Pengelolaan riwayat draft promosi AI, upload PNG 4:5 & 9:16 ke GCS, signed URL, dan retry gambar (WBS 4.4.3–4.5.5)",
        },
        {
            name: "Chat",
            description: "Kanal chatbot publik Tanya Javara untuk widget web (WBS 4.8.1)",
        },
        {
            name: "Telegram",
            description: "Webhook bot Telegram untuk penautan akun (/start) dan opt-out (/stop)",
        },
    ],
    components: {
        securitySchemes: {
            BearerAuth: {
                type: "http",
                scheme: "bearer",
                bearerFormat: "JWT",
                description:
                    "Masukkan access_token hasil login admin (POST /api/v1/auth/login) tanpa awalan 'Bearer '.",
            },
        },
        parameters: {
            EventIdParam: {
                name: "eventId",
                in: "path",
                required: true,
                description: "ID unik event (UUID)",
                schema: { type: "string", minLength: 1, maxLength: 100 },
            },
            RegistrationIdParam: {
                name: "registrationId",
                in: "path",
                required: true,
                description: "ID unik pendaftaran peserta (UUID)",
                schema: { type: "string", minLength: 1, maxLength: 100 },
            },
            DraftIdParam: {
                name: "draftId",
                in: "path",
                required: true,
                description: "ID unik draft promosi (UUID)",
                schema: { type: "string", minLength: 1, maxLength: 100 },
            },
        },
        schemas: {
            ResponseMeta: {
                type: "object",
                required: ["timestamp"],
                properties: {
                    timestamp: {
                        type: "string",
                        format: "date-time",
                        example: "2026-12-01T08:00:00.000Z",
                    },
                },
            },
            ErrorDetail: {
                type: "object",
                required: ["field", "reason"],
                properties: {
                    field: { type: "string", example: "user_contact" },
                    reason: {
                        type: "string",
                        example:
                            "Kontak peserta harus berupa alamat email atau nomor telepon yang valid",
                    },
                },
            },
            ErrorResponse: {
                type: "object",
                required: ["success", "error", "meta"],
                properties: {
                    success: { type: "boolean", example: false },
                    error: {
                        type: "object",
                        required: ["code", "message"],
                        properties: {
                            code: { type: "string", enum: ERROR_CODES },
                            message: { type: "string", example: "Data input tidak valid" },
                            details: {
                                type: "array",
                                items: { $ref: "#/components/schemas/ErrorDetail" },
                            },
                        },
                    },
                    meta: { $ref: "#/components/schemas/ResponseMeta" },
                },
            },
            HealthResponse: {
                type: "object",
                required: ["status", "service", "timestamp"],
                properties: {
                    status: { type: "string", example: "ok" },
                    service: { type: "string", example: "javara-events-api" },
                    timestamp: {
                        type: "string",
                        format: "date-time",
                        example: "2026-12-01T08:00:00.000Z",
                    },
                },
            },
            AdminLoginRequest: {
                type: "object",
                required: ["email", "password"],
                properties: {
                    email: { type: "string", format: "email", example: "admin@javara.co.id" },
                    password: { type: "string", minLength: 1, example: "secret123" },
                },
            },
            AdminProfile: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    email: { type: "string", format: "email", example: "admin@javara.co.id" },
                    name: { type: "string", example: "Admin Javara" },
                    created_at: { type: "string", format: "date-time" },
                    updated_at: { type: "string", format: "date-time" },
                },
            },
            AdminLoginData: {
                type: "object",
                properties: {
                    access_token: { type: "string" },
                    token_type: { type: "string", example: "Bearer" },
                    expires_in: { type: "integer", example: 86400 },
                    admin: {
                        type: "object",
                        properties: {
                            id: { type: "string", format: "uuid" },
                            email: { type: "string", format: "email" },
                            name: { type: "string" },
                            created_at: { type: "string", format: "date-time" },
                        },
                    },
                },
            },
            Event: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    title: {
                        type: "string",
                        example: "Workshop Fermentasi Rempah Nusantara",
                    },
                    theme: { type: "string", example: "Kuliner & Fermentasi" },
                    description: {
                        type: "string",
                        nullable: true,
                        example: "Sesi praktik membuat olahan fermentasi bahan pangan lokal.",
                    },
                    scheduled_at: {
                        type: "string",
                        format: "date-time",
                        example: "2026-12-12T09:00:00.000Z",
                    },
                    location_type: { type: "string", enum: [...LOCATION_TYPES] },
                    location_name: { type: "string", example: "Javara Store Kemang" },
                    collaborator: {
                        type: "string",
                        nullable: true,
                        example: "Komunitas Pangan Lokal",
                    },
                    target_participants: { type: "integer", example: 30 },
                    registrations_count: {
                        type: "integer",
                        minimum: 0,
                        example: 12,
                        description: "Jumlah peserta yang sudah terdaftar pada event ini",
                    },
                    status: { type: "string", enum: [...EVENT_STATUSES] },
                    is_synthetic: { type: "boolean", example: false },
                    created_at: { type: "string", format: "date-time" },
                    updated_at: { type: "string", format: "date-time" },
                },
            },
            CreateEventRequest: {
                type: "object",
                required: [
                    "title",
                    "theme",
                    "scheduled_at",
                    "location_type",
                    "location_name",
                    "target_participants",
                ],
                properties: {
                    title: { type: "string", minLength: 3, maxLength: 200 },
                    theme: { type: "string", minLength: 2, maxLength: 120 },
                    description: { type: "string", maxLength: 5000, nullable: true },
                    scheduled_at: {
                        type: "string",
                        format: "date-time",
                        example: "2026-12-12T09:00:00.000Z",
                    },
                    location_type: { type: "string", enum: [...LOCATION_TYPES] },
                    location_name: { type: "string", minLength: 2, maxLength: 200 },
                    collaborator: { type: "string", maxLength: 200, nullable: true },
                    target_participants: { type: "integer", minimum: 1, maximum: 100000 },
                    status: {
                        type: "string",
                        enum: [...EVENT_STATUSES],
                        default: "draft",
                    },
                },
            },
            UpdateEventRequest: {
                type: "object",
                minProperties: 1,
                properties: {
                    title: { type: "string", minLength: 3, maxLength: 200 },
                    theme: { type: "string", minLength: 2, maxLength: 120 },
                    description: { type: "string", maxLength: 5000, nullable: true },
                    scheduled_at: { type: "string", format: "date-time" },
                    location_type: { type: "string", enum: [...LOCATION_TYPES] },
                    location_name: { type: "string", minLength: 2, maxLength: 200 },
                    collaborator: { type: "string", maxLength: 200, nullable: true },
                    target_participants: { type: "integer", minimum: 1, maximum: 100000 },
                    status: { type: "string", enum: [...EVENT_STATUSES] },
                },
            },
            Registration: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    event_id: { type: "string", format: "uuid" },
                    user_name: { type: "string", example: "Rina Kartika" },
                    user_contact: { type: "string", example: "rina@example.com" },
                    telegram_opt_in: { type: "boolean", example: true },
                    telegram_linked: {
                        type: "boolean",
                        example: false,
                        description:
                            "Bernilai true jika peserta sudah menautkan akun Telegram (/start) dan belum menjalankan /stop.",
                    },
                    reminded_at: { type: "string", format: "date-time", nullable: true },
                    feedback_requested_at: {
                        type: "string",
                        format: "date-time",
                        nullable: true,
                    },
                    registered_at: { type: "string", format: "date-time" },
                },
            },
            RegistrationCreated: {
                description:
                    "Respons pendaftaran baru. Token & deep link Telegram hanya dikirim di sini (ke pendaftar sendiri), tidak di endpoint list/detail.",
                allOf: [
                    { $ref: "#/components/schemas/Registration" },
                    {
                        type: "object",
                        properties: {
                            telegram_link_token: { type: "string", nullable: true },
                            telegram_deep_link: {
                                type: "string",
                                nullable: true,
                                example:
                                    "https://t.me/javara_events_bot?start=31feca995525e84b519ad3f283b9f1bd",
                            },
                        },
                    },
                ],
            },
            CreateRegistrationRequest: {
                type: "object",
                required: ["user_name", "user_contact"],
                properties: {
                    user_name: {
                        type: "string",
                        minLength: 2,
                        maxLength: 120,
                        example: "Rina Kartika",
                    },
                    user_contact: {
                        type: "string",
                        minLength: 5,
                        maxLength: 150,
                        description: "Alamat email atau nomor HP valid (9–15 digit)",
                        example: "rina@example.com",
                    },
                    telegram_opt_in: { type: "boolean", default: false },
                },
            },
            Attendance: {
                type: "object",
                properties: {
                    id: { type: "string", format: "uuid" },
                    registration_id: { type: "string", format: "uuid" },
                    event_id: { type: "string", format: "uuid" },
                    is_attended: { type: "boolean", example: true },
                    attended_at: { type: "string", format: "date-time", nullable: true },
                    marked_by: { type: "string", nullable: true, example: "Admin Javara" },
                    participant: {
                        type: "object",
                        properties: {
                            user_name: { type: "string", example: "Rina Kartika" },
                            user_contact: { type: "string", example: "rina@example.com" },
                            registered_at: { type: "string", format: "date-time" },
                        },
                    },
                },
            },
            RecordAttendanceRequest: {
                type: "object",
                required: ["registration_id"],
                properties: {
                    registration_id: { type: "string", minLength: 1, maxLength: 100 },
                    is_attended: { type: "boolean", default: true },
                    marked_by: {
                        type: "string",
                        maxLength: 100,
                        nullable: true,
                        description:
                            "Opsional. Jika tidak diisi, otomatis memakai nama admin yang sedang login.",
                    },
                },
            },
            UpdateAttendanceRequest: {
                type: "object",
                required: ["is_attended"],
                properties: {
                    is_attended: { type: "boolean", example: true },
                    marked_by: {
                        type: "string",
                        maxLength: 100,
                        nullable: true,
                        description:
                            "Opsional. Jika tidak diisi, otomatis memakai nama admin yang sedang login.",
                    },
                },
            },
            GenerateCaptionRequest: {
                type: "object",
                required: ["topic"],
                properties: {
                    event_id: {
                        type: "string",
                        maxLength: 100,
                        description: "Opsional. Jika diisi, konteks event diambil dari database.",
                    },
                    topic: {
                        type: "string",
                        minLength: 2,
                        maxLength: 300,
                        example: "Workshop Fermentasi Rempah Nusantara",
                    },
                    tone: { type: "string", maxLength: 80, example: "hangat dan edukatif" },
                    platform: { type: "string", maxLength: 80, example: "instagram" },
                    language: { type: "string", maxLength: 20, default: "id", example: "id" },
                    extra_context: { type: "string", maxLength: 1000, nullable: true },
                },
            },
            GenerateImageRequest: {
                type: "object",
                required: ["prompt"],
                properties: {
                    event_id: {
                        type: "string",
                        maxLength: 100,
                        description: "Opsional. Jika diisi, konteks event diambil dari database.",
                    },
                    prompt: {
                        type: "string",
                        minLength: 3,
                        maxLength: 1000,
                        example:
                            "Latar belakang bahan rempah nusantara di meja kayu dengan pencahayaan hangat alami",
                    },
                    style: { type: "string", maxLength: 100, example: "editorial natural" },
                    aspect_ratio: { type: "string", maxLength: 30, example: "4:5" },
                    negative_prompt: {
                        type: "string",
                        maxLength: 500,
                        nullable: true,
                        example: "text, watermark, blurry",
                    },
                },
            },
            AiBridgeData: {
                type: "object",
                properties: {
                    endpoint: { type: "string", example: "/generate-caption" },
                    result: {
                        type: "object",
                        additionalProperties: true,
                        description: "Payload hasil dari service javara-events-ai",
                    },
                },
            },
            PromoDraftImage: {
                type: "object",
                required: [
                    "ratio",
                    "status",
                    "model_used",
                    "fallback_used",
                    "error_code",
                    "signed_url",
                    "signed_url_expires_at",
                ],
                properties: {
                    ratio: { type: "string", enum: [...IMAGE_RATIOS], example: "4:5" },
                    status: { type: "string", enum: [...IMAGE_STATUSES], example: "success" },
                    model_used: {
                        type: "string",
                        nullable: true,
                        example: "gemini-2.5-flash-image",
                    },
                    fallback_used: { type: "boolean", example: false },
                    error_code: {
                        type: "string",
                        nullable: true,
                        description:
                            "AI_IMAGE_FAILED | INVALID_IMAGE | UPLOAD_FAILED | AI_SERVICE_ERROR | AI_SERVICE_TIMEOUT | AI_SERVICE_UNAVAILABLE",
                        example: null,
                    },
                    signed_url: {
                        type: "string",
                        nullable: true,
                        description: "Signed URL Cloud Storage berumur 15 menit (null bila gagal)",
                    },
                    signed_url_expires_at: {
                        type: "string",
                        format: "date-time",
                        nullable: true,
                    },
                },
            },
            PromoDraft: {
                type: "object",
                required: [
                    "id",
                    "event_id",
                    "attempt",
                    "caption",
                    "caption_original",
                    "caption_model_used",
                    "caption_fallback_used",
                    "image_retry_count",
                    "images",
                    "disclaimer",
                    "created_at",
                    "updated_at",
                ],
                properties: {
                    id: { type: "string", format: "uuid" },
                    event_id: { type: "string", format: "uuid" },
                    attempt: { type: "integer", minimum: 1, example: 1 },
                    caption: { type: "string" },
                    caption_original: { type: "string" },
                    caption_model_used: { type: "string", example: "gemini-2.5-flash" },
                    caption_fallback_used: { type: "boolean", example: false },
                    image_retry_count: { type: "integer", minimum: 0, maximum: 3, example: 0 },
                    images: {
                        type: "array",
                        items: { $ref: "#/components/schemas/PromoDraftImage" },
                    },
                    disclaimer: { type: "string", example: "Draft AI — wajib ditinjau" },
                    created_at: { type: "string", format: "date-time" },
                    updated_at: { type: "string", format: "date-time" },
                },
            },
            PromoDraftDownload: {
                type: "object",
                required: [
                    "draft_id",
                    "event_id",
                    "ratio",
                    "file_name",
                    "object_path",
                    "signed_url",
                    "signed_url_expires_at",
                ],
                properties: {
                    draft_id: { type: "string", format: "uuid" },
                    event_id: { type: "string", format: "uuid" },
                    ratio: { type: "string", enum: [...IMAGE_RATIOS], example: "4:5" },
                    file_name: { type: "string", example: "evt_001-drf_014-4x5.png" },
                    object_path: {
                        type: "string",
                        example: "drafts/evt_001/drf_014-4x5.png",
                    },
                    signed_url: { type: "string" },
                    signed_url_expires_at: { type: "string", format: "date-time" },
                },
            },
            UpdatePromoDraftCaptionRequest: {
                type: "object",
                required: ["caption"],
                properties: {
                    caption: {
                        type: "string",
                        minLength: 1,
                        maxLength: 2200,
                        example: "Yuk ikuti Workshop Fermentasi Pangan Nusantara di Javara Kemang!",
                    },
                },
            },
            RetryPromoImageRequest: {
                type: "object",
                properties: {
                    ratios: {
                        type: "array",
                        minItems: 1,
                        maxItems: 2,
                        uniqueItems: true,
                        items: { type: "string", enum: [...IMAGE_RATIOS] },
                        description:
                            "Opsional. Jika dikosongkan, seluruh rasio berstatus failed pada draft ini akan diulang.",
                        example: ["9:16"],
                    },
                },
            },
            WebChatRequest: {
                type: "object",
                required: ["message", "session_id"],
                properties: {
                    message: {
                        type: "string",
                        minLength: 1,
                        maxLength: 500,
                        example: "Apa aja produk unggulan di Javara Store Kemang?",
                    },
                    session_id: {
                        type: "string",
                        format: "uuid",
                        description: "UUID v4 sesi anonim dari browser (sessionStorage)",
                        example: "3f2b8c1e-7a4d-4e2b-9c11-5d0e6f7a8b9c",
                    },
                    event_id: {
                        type: "string",
                        maxLength: 100,
                        nullable: true,
                        description:
                            "ID event opsional saat peserta berada di halaman detail event",
                        example: "evt_001",
                    },
                },
            },
            WebChatData: {
                type: "object",
                required: ["reply", "session_id", "route"],
                properties: {
                    reply: {
                        type: "string",
                        example:
                            "Javara Store Kemang menghadirkan berbagai produk pangan natural, organik, dan artisan Indonesia.",
                    },
                    session_id: {
                        type: "string",
                        format: "uuid",
                        example: "3f2b8c1e-7a4d-4e2b-9c11-5d0e6f7a8b9c",
                    },
                    route: {
                        type: "string",
                        enum: [
                            "event_context",
                            "template",
                            "rag",
                            "escalate",
                            "out_of_scope",
                            "clarification",
                        ],
                        example: "rag",
                    },
                },
            },
        },
    },
    paths: {
        "/health": {
            get: {
                tags: ["Health"],
                summary: "Cek kesehatan layanan API",
                responses: {
                    200: {
                        description: "Layanan berjalan normal",
                        content: {
                            "application/json": {
                                schema: { $ref: "#/components/schemas/HealthResponse" },
                            },
                        },
                    },
                },
            },
        },
        "/auth/login": {
            post: {
                tags: ["Auth"],
                summary: "Login admin untuk mendapatkan Bearer token",
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/AdminLoginRequest" },
                        },
                    },
                },
                responses: {
                    200: successResponse("Login berhasil", {
                        $ref: "#/components/schemas/AdminLoginData",
                    }),
                    401: errorResponse("Email atau password admin tidak valid"),
                    422: errorResponse("Validasi input gagal"),
                    429: errorResponse(
                        "Terlalu banyak percobaan login dalam 15 menit terakhir (maks. 10 percobaan per IP)",
                    ),
                },
            },
        },
        "/auth/me": {
            get: {
                tags: ["Auth"],
                summary: "[Admin] Ambil profil admin yang sedang login",
                security: adminSecurity,
                responses: {
                    200: successResponse("Profil admin berhasil diambil", {
                        $ref: "#/components/schemas/AdminProfile",
                    }),
                    401: errorResponse("Token tidak ada, tidak valid, atau kedaluwarsa"),
                    404: errorResponse("Akun admin tidak ditemukan"),
                },
            },
        },
        "/events": {
            get: {
                tags: ["Events"],
                summary: "Ambil daftar event dengan filter opsional",
                parameters: [
                    {
                        name: "status",
                        in: "query",
                        schema: { type: "string", enum: [...EVENT_STATUSES] },
                    },
                    {
                        name: "location_type",
                        in: "query",
                        schema: { type: "string", enum: [...LOCATION_TYPES] },
                    },
                    {
                        name: "theme",
                        in: "query",
                        description: "Pencarian parsial (case-insensitive) berdasarkan tema",
                        schema: { type: "string", maxLength: 120 },
                    },
                ],
                responses: {
                    200: successResponse("Daftar event berhasil diambil", {
                        type: "array",
                        items: { $ref: "#/components/schemas/Event" },
                    }),
                    422: errorResponse("Parameter filter tidak valid"),
                },
            },
            post: {
                tags: ["Events"],
                summary: "[Admin] Buat event baru",
                security: adminSecurity,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/CreateEventRequest" },
                        },
                    },
                },
                responses: {
                    201: successResponse("Event berhasil dibuat", {
                        $ref: "#/components/schemas/Event",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    422: errorResponse("Data event tidak valid"),
                },
            },
        },
        "/events/{eventId}": {
            get: {
                tags: ["Events"],
                summary: "Ambil detail event berdasarkan ID",
                parameters: [{ $ref: "#/components/parameters/EventIdParam" }],
                responses: {
                    200: successResponse("Detail event berhasil diambil", {
                        $ref: "#/components/schemas/Event",
                    }),
                    404: errorResponse("Event tidak ditemukan"),
                    422: errorResponse("Parameter eventId tidak valid"),
                },
            },
            patch: {
                tags: ["Events"],
                summary: "[Admin] Perbarui data event",
                security: adminSecurity,
                parameters: [{ $ref: "#/components/parameters/EventIdParam" }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/UpdateEventRequest" },
                        },
                    },
                },
                responses: {
                    200: successResponse("Event berhasil diperbarui", {
                        $ref: "#/components/schemas/Event",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                    422: errorResponse("Data pembaruan tidak valid"),
                },
            },
            delete: {
                tags: ["Events"],
                summary: "[Admin] Hapus event (hanya jika belum memiliki pendaftar)",
                security: adminSecurity,
                parameters: [{ $ref: "#/components/parameters/EventIdParam" }],
                responses: {
                    200: successResponse("Event berhasil dihapus", {
                        type: "object",
                        properties: { id: { type: "string", format: "uuid" } },
                    }),
                    400: errorResponse("Event tidak dapat dihapus karena sudah memiliki pendaftar"),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                },
            },
        },
        "/events/{eventId}/registrations": {
            get: {
                tags: ["Registrations"],
                summary: "[Admin] Ambil daftar pendaftar pada event tertentu",
                security: adminSecurity,
                parameters: [
                    { $ref: "#/components/parameters/EventIdParam" },
                    {
                        name: "search",
                        in: "query",
                        description: "Cari berdasarkan nama atau kontak peserta",
                        schema: { type: "string", maxLength: 100 },
                    },
                    {
                        name: "telegram_opt_in",
                        in: "query",
                        schema: { type: "boolean" },
                    },
                ],
                responses: {
                    200: successResponse("Daftar pendaftaran berhasil diambil", {
                        type: "array",
                        items: { $ref: "#/components/schemas/Registration" },
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                },
            },
            post: {
                tags: ["Registrations"],
                summary: "Daftarkan peserta baru ke event berstatus published",
                parameters: [{ $ref: "#/components/parameters/EventIdParam" }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/CreateRegistrationRequest" },
                        },
                    },
                },
                responses: {
                    201: successResponse("Pendaftaran peserta berhasil", {
                        $ref: "#/components/schemas/RegistrationCreated",
                    }),
                    400: errorResponse("Event belum berstatus 'published'"),
                    404: errorResponse("Event tidak ditemukan"),
                    409: errorResponse("Kontak sudah terdaftar pada event ini"),
                    422: errorResponse("Data pendaftaran tidak valid"),
                },
            },
        },
        "/events/{eventId}/registrations/{registrationId}": {
            get: {
                tags: ["Registrations"],
                summary: "[Admin] Ambil detail pendaftaran peserta tertentu",
                security: adminSecurity,
                parameters: [
                    { $ref: "#/components/parameters/EventIdParam" },
                    { $ref: "#/components/parameters/RegistrationIdParam" },
                ],
                responses: {
                    200: successResponse("Detail pendaftaran berhasil diambil", {
                        $ref: "#/components/schemas/Registration",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Pendaftaran tidak ditemukan pada event ini"),
                },
            },
        },
        "/events/{eventId}/attendances": {
            get: {
                tags: ["Attendances"],
                summary: "[Admin] Ambil daftar kehadiran peserta pada event tertentu",
                security: adminSecurity,
                parameters: [
                    { $ref: "#/components/parameters/EventIdParam" },
                    {
                        name: "is_attended",
                        in: "query",
                        schema: { type: "boolean" },
                    },
                    {
                        name: "search",
                        in: "query",
                        description: "Cari berdasarkan nama atau kontak peserta",
                        schema: { type: "string", maxLength: 100 },
                    },
                ],
                responses: {
                    200: successResponse("Daftar kehadiran peserta berhasil diambil", {
                        type: "array",
                        items: { $ref: "#/components/schemas/Attendance" },
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                },
            },
            post: {
                tags: ["Attendances"],
                summary: "[Admin] Catat atau perbarui kehadiran peserta (upsert)",
                security: adminSecurity,
                parameters: [{ $ref: "#/components/parameters/EventIdParam" }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/RecordAttendanceRequest" },
                        },
                    },
                },
                responses: {
                    200: successResponse("Status kehadiran peserta berhasil disimpan", {
                        $ref: "#/components/schemas/Attendance",
                    }),
                    400: errorResponse("Event berstatus 'draft' atau 'cancelled'"),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event atau pendaftaran tidak ditemukan"),
                    422: errorResponse("Data kehadiran tidak valid"),
                },
            },
        },
        "/events/{eventId}/attendances/{registrationId}": {
            get: {
                tags: ["Attendances"],
                summary: "[Admin] Ambil detail status kehadiran peserta tertentu",
                security: adminSecurity,
                parameters: [
                    { $ref: "#/components/parameters/EventIdParam" },
                    { $ref: "#/components/parameters/RegistrationIdParam" },
                ],
                responses: {
                    200: successResponse("Detail kehadiran peserta berhasil diambil", {
                        $ref: "#/components/schemas/Attendance",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Pendaftaran atau data kehadiran tidak ditemukan"),
                },
            },
            patch: {
                tags: ["Attendances"],
                summary: "[Admin] Perbarui status kehadiran peserta tertentu",
                security: adminSecurity,
                parameters: [
                    { $ref: "#/components/parameters/EventIdParam" },
                    { $ref: "#/components/parameters/RegistrationIdParam" },
                ],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/UpdateAttendanceRequest" },
                        },
                    },
                },
                responses: {
                    200: successResponse("Status kehadiran peserta berhasil diperbarui", {
                        $ref: "#/components/schemas/Attendance",
                    }),
                    400: errorResponse("Event berstatus 'draft' atau 'cancelled'"),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event atau pendaftaran tidak ditemukan"),
                    422: errorResponse("Data pembaruan kehadiran tidak valid"),
                },
            },
        },
        "/ai/generate-caption": {
            post: {
                tags: ["AI Generator"],
                summary: "[Admin] Generate caption promosi melalui AI service",
                security: adminSecurity,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/GenerateCaptionRequest" },
                        },
                    },
                },
                responses: {
                    200: successResponse("Caption berhasil digenerate melalui AI service", {
                        $ref: "#/components/schemas/AiBridgeData",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    422: errorResponse("Data permintaan caption tidak valid"),
                    429: errorResponse(
                        "Terlalu banyak permintaan generate (maks. 10 per menit per akun admin)",
                    ),
                    502: errorResponse("AI service mengembalikan error"),
                    503: errorResponse("AI service tidak dapat dihubungi"),
                    504: errorResponse("Permintaan ke AI service timeout"),
                },
            },
        },
        "/ai/generate-image": {
            post: {
                tags: ["AI Generator"],
                summary: "[Admin] Generate gambar promosi melalui AI service",
                security: adminSecurity,
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/GenerateImageRequest" },
                        },
                    },
                },
                responses: {
                    200: successResponse("Gambar berhasil digenerate melalui AI service", {
                        $ref: "#/components/schemas/AiBridgeData",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    422: errorResponse("Data permintaan gambar tidak valid"),
                    429: errorResponse(
                        "Terlalu banyak permintaan generate (maks. 10 per menit per akun admin)",
                    ),
                    502: errorResponse("AI service mengembalikan error"),
                    503: errorResponse("AI service tidak dapat dihubungi"),
                    504: errorResponse("Permintaan ke AI service timeout"),
                },
            },
        },
        "/chat": {
            post: {
                tags: ["Chat"],
                summary: "Kirim pesan ke chatbot publik Tanya Javara (widget web)",
                description:
                    "Endpoint publik dengan rate limit maks 10 pesan/menit per IP dan per session_id. BE menyusun konteks event dari DB, meneruskan ke AI service /chat, dan menyimpan riwayat ke chat_logs.",
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/WebChatRequest" },
                        },
                    },
                },
                responses: {
                    200: successResponse("Balasan chatbot berhasil dibuat", {
                        $ref: "#/components/schemas/WebChatData",
                    }),
                    404: errorResponse("Event yang dirujuk event_id tidak ditemukan"),
                    422: errorResponse("Validasi pesan atau session_id gagal"),
                    429: errorResponse("Batas 10 pesan/menit terlampaui"),
                    502: errorResponse("AI service mengembalikan error"),
                    503: errorResponse("AI service tidak tersedia atau model belum siap"),
                    504: errorResponse("Permintaan ke AI service timeout (>30 detik)"),
                },
            },
        },
        "/telegram/webhook": {
            post: {
                tags: ["Telegram"],
                summary: "Menerima update webhook dari server Telegram",
                parameters: [
                    {
                        name: "x-telegram-bot-api-secret-token",
                        in: "header",
                        required: true,
                        description: "Secret token yang didaftarkan saat setWebhook",
                        schema: { type: "string" },
                    },
                ],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                type: "object",
                                additionalProperties: true,
                            },
                        },
                    },
                },
                responses: {
                    200: successResponse("Update webhook Telegram berhasil diproses", {
                        type: "object",
                        additionalProperties: true,
                    }),
                    401: errorResponse("Secret token webhook Telegram tidak valid"),
                    422: errorResponse("Payload webhook Telegram tidak valid"),
                    503: errorResponse(
                        "TELEGRAM_WEBHOOK_SECRET belum diatur di server, semua update ditolak",
                    ),
                },
            },
        },
        "/events/{eventId}/promo-drafts": {
            get: {
                tags: ["Promo Drafts"],
                summary: "[Admin] Ambil riwayat draft promosi event beserta signed URL 15 menit",
                security: adminSecurity,
                parameters: [{ $ref: "#/components/parameters/EventIdParam" }],
                responses: {
                    200: successResponse("Riwayat draft promosi berhasil diambil", {
                        type: "array",
                        items: { $ref: "#/components/schemas/PromoDraft" },
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                },
            },
        },
        "/events/{eventId}/promo-drafts/generate": {
            post: {
                tags: ["Promo Drafts"],
                summary:
                    "[Admin] Generate caption + gambar 4:5 & 9:16, upload ke GCS, dan simpan draft baru",
                description:
                    "Memanggil /generate-caption dan /generate-image secara paralel. Dibatasi maks 10 draft per event per hari (WIB). Bila caption berhasil tetapi salah satu/semua gambar gagal, draft tetap disimpan dengan status gambar failed.",
                security: adminSecurity,
                parameters: [{ $ref: "#/components/parameters/EventIdParam" }],
                responses: {
                    201: successResponse("Draft promosi berhasil dibuat", {
                        $ref: "#/components/schemas/PromoDraft",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                    429: errorResponse(
                        "Batas 10 draft per event per hari (WIB) atau rate limit per menit tercapai",
                    ),
                    502: errorResponse("AI service mengembalikan error saat generate caption"),
                    503: errorResponse("AI service tidak dapat dihubungi"),
                    504: errorResponse("Permintaan generate caption timeout"),
                },
            },
        },
        "/promo-drafts/{draftId}": {
            patch: {
                tags: ["Promo Drafts"],
                summary: "[Admin] Simpan suntingan caption pada draft promosi",
                security: adminSecurity,
                parameters: [{ $ref: "#/components/parameters/DraftIdParam" }],
                requestBody: {
                    required: true,
                    content: {
                        "application/json": {
                            schema: {
                                $ref: "#/components/schemas/UpdatePromoDraftCaptionRequest",
                            },
                        },
                    },
                },
                responses: {
                    200: successResponse("Caption draft promosi berhasil diperbarui", {
                        $ref: "#/components/schemas/PromoDraft",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Draft promosi tidak ditemukan"),
                    422: errorResponse("Caption kosong atau melebihi 2.200 karakter"),
                },
            },
        },
        "/promo-drafts/{draftId}/download": {
            get: {
                tags: ["Promo Drafts"],
                summary:
                    "[Admin] Hasilkan signed URL baru (15 menit) untuk pratinjau/unduh gambar PNG",
                security: adminSecurity,
                parameters: [
                    { $ref: "#/components/parameters/DraftIdParam" },
                    {
                        name: "ratio",
                        in: "query",
                        required: true,
                        description: "Rasio gambar yang ingin diunduh ('4:5' atau '9:16')",
                        schema: { type: "string", enum: [...IMAGE_RATIOS] },
                    },
                ],
                responses: {
                    200: successResponse("Signed URL gambar promosi berhasil dibuat", {
                        $ref: "#/components/schemas/PromoDraftDownload",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Draft atau gambar untuk rasio tersebut tidak tersedia"),
                    422: errorResponse("Parameter ratio tidak valid"),
                    503: errorResponse("Layanan penyimpanan gambar sedang tidak tersedia"),
                },
            },
        },
        "/promo-drafts/{draftId}/retry-image": {
            post: {
                tags: ["Promo Drafts"],
                summary: "[Admin] Ulang generate & upload gambar untuk rasio berstatus failed",
                description:
                    "Memperbarui draft yang sama (tidak menambah hitungan kuota 10 draft/hari), dibatasi maks 3 percobaan ulang per draft.",
                security: adminSecurity,
                parameters: [{ $ref: "#/components/parameters/DraftIdParam" }],
                requestBody: {
                    required: false,
                    content: {
                        "application/json": {
                            schema: { $ref: "#/components/schemas/RetryPromoImageRequest" },
                        },
                    },
                },
                responses: {
                    200: successResponse("Percobaan ulang gambar promosi berhasil diproses", {
                        $ref: "#/components/schemas/PromoDraft",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Draft atau event tidak ditemukan"),
                    422: errorResponse("Rasio yang diminta tidak berstatus failed"),
                    429: errorResponse(
                        "Batas maksimal 3 percobaan ulang gambar per draft tercapai",
                    ),
                },
            },
        },
    },
};

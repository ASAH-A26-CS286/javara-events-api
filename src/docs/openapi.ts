import type { JsonObject } from "swagger-ui-express";
import {
    EVENT_STATUSES,
    IMAGE_RATIOS,
    IMAGE_STATUSES,
    LOCATION_TYPES,
    SENTIMENTS,
    SENTIMENT_FILTERS,
    TELEGRAM_STATUSES,
} from "../constants/enums";
import { ErrorCode } from "../constants/errors";
import { DEFAULT_PAGE, DEFAULT_PAGE_LIMIT, MAX_PAGE, MAX_PAGE_LIMIT } from "../lib/pagination";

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

const paginationParams = [
    { $ref: "#/components/parameters/PageParam" },
    { $ref: "#/components/parameters/LimitParam" },
];

/** Skema `data` daftar berhalaman: `{ items, pagination }`. */
const paginatedData = (itemSchemaRef: string): JsonObject => ({
    type: "object",
    required: ["items", "pagination"],
    properties: {
        items: { type: "array", items: { $ref: itemSchemaRef } },
        pagination: { $ref: "#/components/schemas/PaginationMeta" },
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
                "Pengelolaan riwayat draft promosi AI, upload PNG 4:5 & 9:16 ke GCS, signed URL, dan retry gambar",
        },
        {
            name: "Chat",
            description: "Kanal chatbot publik Tanya Javara untuk widget web",
        },
        {
            name: "Telegram",
            description:
                "Webhook bot Telegram untuk /start, /stop, balasan feedback H+1, dan penerusan pesan ke chatbot Tanya Javara",
        },
        {
            name: "Internal Jobs",
            description:
                "Endpoint internal terjadwal (Cloud Scheduler) untuk pengingat H-1 dan permintaan feedback H+1",
        },
        {
            name: "Dashboard & Feedbacks",
            description:
                "Agregasi metrik performa event dan daftar sentimen feedback peserta untuk admin",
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
            InternalJobKey: {
                type: "apiKey",
                in: "header",
                name: "X-Internal-Job-Key",
                description: "Kunci rahasia Cloud Scheduler untuk menjalankan job internal harian.",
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
            PageParam: {
                name: "page",
                in: "query",
                required: false,
                description:
                    "Nomor halaman (mulai dari 1). Halaman di luar jangkauan mengembalikan `items` kosong.",
                schema: { type: "integer", minimum: 1, maximum: MAX_PAGE, default: DEFAULT_PAGE },
            },
            LimitParam: {
                name: "limit",
                in: "query",
                required: false,
                description: "Jumlah item per halaman",
                schema: {
                    type: "integer",
                    minimum: 1,
                    maximum: MAX_PAGE_LIMIT,
                    default: DEFAULT_PAGE_LIMIT,
                },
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
                    remember_me: {
                        type: "boolean",
                        default: false,
                        description:
                            "`true`: token berlaku 7 hari. `false` atau tidak dikirim: token berlaku 24 jam.",
                    },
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
                    expires_in: {
                        type: "integer",
                        description:
                            "Masa berlaku token dalam detik: 86400 (24 jam) atau 604800 (7 hari) bila `remember_me: true`",
                        example: 86400,
                    },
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
            RegistrationListItem: {
                description:
                    "Item daftar pendaftar (admin): field Registration ditambah status hadir dan status Telegram.",
                allOf: [
                    { $ref: "#/components/schemas/Registration" },
                    {
                        type: "object",
                        required: ["telegram_status", "is_attended", "attended_at"],
                        properties: {
                            telegram_status: {
                                type: "string",
                                enum: [...TELEGRAM_STATUSES],
                                example: "pending",
                                description:
                                    "`linked` = sudah tertaut, `pending` = opt-in tetapi belum tertaut, `none` = tidak opt-in.",
                            },
                            is_attended: {
                                type: "boolean",
                                example: false,
                                description:
                                    "false juga untuk pendaftar yang belum pernah di-check-in (belum ada data kehadiran).",
                            },
                            attended_at: {
                                type: "string",
                                format: "date-time",
                                nullable: true,
                                example: null,
                            },
                        },
                    },
                ],
            },
            RegistrationSummary: {
                type: "object",
                description:
                    "Ringkasan SELURUH pendaftar event; tidak terpengaruh is_attended, search, telegram_opt_in, maupun page/limit.",
                required: ["total", "attended", "telegram_linked", "telegram_pending"],
                properties: {
                    total: { type: "integer", example: 24 },
                    attended: { type: "integer", example: 8 },
                    telegram_linked: { type: "integer", example: 14 },
                    telegram_pending: { type: "integer", example: 5 },
                },
            },
            RegistrationListData: {
                type: "object",
                required: ["items", "pagination", "summary"],
                properties: {
                    items: {
                        type: "array",
                        items: { $ref: "#/components/schemas/RegistrationListItem" },
                    },
                    pagination: { $ref: "#/components/schemas/PaginationMeta" },
                    summary: { $ref: "#/components/schemas/RegistrationSummary" },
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
                                    "https://t.me/javara_events_a26_bot?start=31feca995525e84b519ad3f283b9f1bd",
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
            TelegramJobErrorItem: {
                type: "object",
                required: ["registration_id", "chat_id", "blocked", "reason"],
                properties: {
                    registration_id: { type: "string", format: "uuid" },
                    chat_id: { type: "string", example: "123456789" },
                    blocked: { type: "boolean", example: true },
                    reason: {
                        type: "string",
                        example: "Forbidden: bot was blocked by the user",
                    },
                },
            },
            TelegramJobSummary: {
                type: "object",
                required: ["target_date_wib", "total_eligible", "sent", "failed", "errors"],
                properties: {
                    target_date_wib: { type: "string", format: "date", example: "2026-12-10" },
                    total_eligible: { type: "integer", example: 15 },
                    sent: { type: "integer", example: 14 },
                    failed: { type: "integer", example: 1 },
                    errors: {
                        type: "array",
                        items: { $ref: "#/components/schemas/TelegramJobErrorItem" },
                    },
                },
            },
            DashboardFiltersApplied: {
                type: "object",
                required: ["location_type", "start_date", "end_date", "theme", "collaborator"],
                properties: {
                    location_type: {
                        type: "string",
                        enum: ["all", ...LOCATION_TYPES],
                        example: "all",
                    },
                    start_date: {
                        type: "string",
                        format: "date",
                        nullable: true,
                        example: "2026-01-01",
                    },
                    end_date: {
                        type: "string",
                        format: "date",
                        nullable: true,
                        example: "2026-12-31",
                    },
                    theme: { type: "string", nullable: true, example: "workshop_tasting" },
                    collaborator: {
                        type: "string",
                        nullable: true,
                        description: "Nama kolaborator mitra, 'none' untuk mandiri, atau null",
                        example: null,
                    },
                },
            },
            DashboardKpi: {
                type: "object",
                required: [
                    "total_events",
                    "total_target",
                    "total_registrations",
                    "total_attendances",
                    "fill_rate",
                    "attendance_rate",
                    "achievement_rate",
                    "no_show_rate",
                    "total_feedbacks",
                    "unclassified_feedbacks",
                    "positive_feedback_rate",
                ],
                properties: {
                    total_events: { type: "integer", example: 300 },
                    total_target: { type: "integer", example: 9000 },
                    total_registrations: { type: "integer", example: 7650 },
                    total_attendances: { type: "integer", example: 6502 },
                    fill_rate: { type: "number", nullable: true, example: 0.85 },
                    attendance_rate: {
                        type: "number",
                        nullable: true,
                        description:
                            "Dihitung hanya dari event berstatus completed (presensi final); null jika tidak ada event completed atau penyebutnya 0.",
                        example: 0.8499,
                    },
                    achievement_rate: {
                        type: "number",
                        nullable: true,
                        description:
                            "Dihitung hanya dari event berstatus completed (presensi final); null jika tidak ada event completed atau penyebutnya 0.",
                        example: 0.7224,
                    },
                    no_show_rate: {
                        type: "number",
                        nullable: true,
                        description: "1 - attendance_rate (cakupan event completed yang sama).",
                        example: 0.1501,
                    },
                    total_feedbacks: { type: "integer", example: 1240 },
                    unclassified_feedbacks: { type: "integer", example: 0 },
                    positive_feedback_rate: { type: "number", nullable: true, example: 0.82 },
                },
            },
            DashboardLocationComparisonItem: {
                type: "object",
                required: [
                    "location_type",
                    "total_events",
                    "fill_rate",
                    "attendance_rate",
                    "achievement_rate",
                    "positive_feedback_rate",
                ],
                properties: {
                    location_type: {
                        type: "string",
                        enum: LOCATION_TYPES,
                        example: "javara_store_kemang",
                    },
                    total_events: { type: "integer", example: 180 },
                    fill_rate: { type: "number", nullable: true, example: 0.88 },
                    attendance_rate: {
                        type: "number",
                        nullable: true,
                        description:
                            "Dihitung hanya dari event berstatus completed (presensi final); null jika tidak ada event completed atau penyebutnya 0.",
                        example: 0.87,
                    },
                    achievement_rate: {
                        type: "number",
                        nullable: true,
                        description:
                            "Dihitung hanya dari event berstatus completed (presensi final); null jika tidak ada event completed atau penyebutnya 0.",
                        example: 0.7656,
                    },
                    positive_feedback_rate: { type: "number", nullable: true, example: 0.85 },
                },
            },
            DashboardTrendItem: {
                type: "object",
                required: [
                    "period",
                    "total_events",
                    "total_target",
                    "total_registrations",
                    "total_attendances",
                    "fill_rate",
                    "attendance_rate",
                    "achievement_rate",
                    "positive_feedback_rate",
                ],
                properties: {
                    period: { type: "string", example: "2026-10" },
                    total_events: { type: "integer", example: 25 },
                    total_target: { type: "integer", example: 750 },
                    total_registrations: { type: "integer", example: 640 },
                    total_attendances: { type: "integer", example: 550 },
                    fill_rate: { type: "number", nullable: true, example: 0.8533 },
                    attendance_rate: {
                        type: "number",
                        nullable: true,
                        description:
                            "Dihitung hanya dari event berstatus completed (presensi final); null jika tidak ada event completed atau penyebutnya 0.",
                        example: 0.8594,
                    },
                    achievement_rate: {
                        type: "number",
                        nullable: true,
                        description:
                            "Dihitung hanya dari event berstatus completed (presensi final); null jika tidak ada event completed atau penyebutnya 0.",
                        example: 0.7333,
                    },
                    positive_feedback_rate: { type: "number", nullable: true, example: 0.84 },
                },
            },
            DashboardEventMetricsItem: {
                type: "object",
                required: [
                    "id",
                    "title",
                    "theme",
                    "location_type",
                    "collaborator",
                    "status",
                    "scheduled_at",
                    "target_participants",
                    "total_registrations",
                    "total_attendances",
                    "fill_rate",
                    "attendance_rate",
                    "achievement_rate",
                    "total_feedbacks",
                    "positive_feedbacks",
                    "negative_feedbacks",
                    "unclassified_feedbacks",
                    "positive_feedback_rate",
                ],
                properties: {
                    id: { type: "string", format: "uuid" },
                    title: { type: "string", example: "Workshop Fermentasi Pangan Nusantara" },
                    theme: { type: "string", example: "workshop_tasting" },
                    location_type: {
                        type: "string",
                        enum: LOCATION_TYPES,
                        example: "javara_store_kemang",
                    },
                    collaborator: { type: "string", nullable: true, example: "Kopi Tuku" },
                    status: {
                        type: "string",
                        enum: EVENT_STATUSES,
                        example: "completed",
                    },
                    scheduled_at: {
                        type: "string",
                        format: "date-time",
                        example: "2026-12-05T03:00:00.000Z",
                    },
                    target_participants: { type: "integer", example: 30 },
                    total_registrations: { type: "integer", example: 28 },
                    total_attendances: { type: "integer", example: 25 },
                    fill_rate: { type: "number", nullable: true, example: 0.9333 },
                    attendance_rate: {
                        type: "number",
                        nullable: true,
                        description:
                            "null untuk event yang belum completed karena presensinya belum final.",
                        example: 0.8929,
                    },
                    achievement_rate: {
                        type: "number",
                        nullable: true,
                        description:
                            "null untuk event yang belum completed karena presensinya belum final.",
                        example: 0.8333,
                    },
                    total_feedbacks: { type: "integer", example: 22 },
                    positive_feedbacks: { type: "integer", example: 18 },
                    negative_feedbacks: { type: "integer", example: 2 },
                    unclassified_feedbacks: { type: "integer", example: 2 },
                    positive_feedback_rate: { type: "number", nullable: true, example: 0.9 },
                },
            },
            DashboardSummaryData: {
                type: "object",
                required: [
                    "is_synthetic_data",
                    "data_label",
                    "filters_applied",
                    "kpi",
                    "location_comparison",
                    "trends",
                    "events",
                ],
                properties: {
                    is_synthetic_data: { type: "boolean", example: true },
                    data_label: { type: "string", example: "Data synthetic" },
                    filters_applied: { $ref: "#/components/schemas/DashboardFiltersApplied" },
                    kpi: { $ref: "#/components/schemas/DashboardKpi" },
                    location_comparison: {
                        type: "array",
                        items: { $ref: "#/components/schemas/DashboardLocationComparisonItem" },
                    },
                    trends: {
                        type: "array",
                        items: { $ref: "#/components/schemas/DashboardTrendItem" },
                    },
                    events: {
                        type: "array",
                        items: { $ref: "#/components/schemas/DashboardEventMetricsItem" },
                    },
                },
            },
            FeedbackSummary: {
                type: "object",
                required: [
                    "total",
                    "positive",
                    "negative",
                    "unclassified",
                    "positive_feedback_rate",
                ],
                properties: {
                    total: { type: "integer", example: 40 },
                    positive: { type: "integer", example: 34 },
                    negative: { type: "integer", example: 6 },
                    unclassified: { type: "integer", example: 0 },
                    positive_feedback_rate: { type: "number", nullable: true, example: 0.85 },
                },
            },
            FeedbackItem: {
                type: "object",
                required: [
                    "id",
                    "event_id",
                    "event_title",
                    "text",
                    "sentiment",
                    "confidence",
                    "created_at",
                ],
                properties: {
                    id: { type: "string", format: "uuid" },
                    event_id: { type: "string", format: "uuid" },
                    event_title: {
                        type: "string",
                        example: "Workshop Fermentasi Pangan Nusantara",
                    },
                    text: {
                        type: "string",
                        example: "Ruangan agak panas dan mulai sedikit terlambat dari jadwal.",
                    },
                    sentiment: {
                        type: "string",
                        enum: SENTIMENTS,
                        nullable: true,
                        example: "negative",
                    },
                    confidence: { type: "number", nullable: true, example: 0.88 },
                    created_at: {
                        type: "string",
                        format: "date-time",
                        example: "2026-12-06T04:15:00.000Z",
                    },
                },
            },
            PaginationMeta: {
                type: "object",
                required: ["page", "limit", "total_items", "total_pages"],
                properties: {
                    page: { type: "integer", example: 1 },
                    limit: { type: "integer", example: 20 },
                    total_items: { type: "integer", example: 40 },
                    total_pages: { type: "integer", example: 2 },
                },
            },
            FeedbackListData: {
                type: "object",
                required: ["classification_label", "summary", "items", "pagination"],
                properties: {
                    classification_label: {
                        type: "string",
                        example: "Hasil klasifikasi model AI",
                    },
                    summary: { $ref: "#/components/schemas/FeedbackSummary" },
                    items: {
                        type: "array",
                        items: { $ref: "#/components/schemas/FeedbackItem" },
                    },
                    pagination: { $ref: "#/components/schemas/PaginationMeta" },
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
                description:
                    "Event mendatang (termasuk yang berlangsung hari ini, WIB) ditampilkan lebih dulu, diurutkan dari yang paling dekat. Event lampau menyusul di halaman akhir, diurutkan dari yang paling baru lewat.",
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
                    ...paginationParams,
                ],
                responses: {
                    200: successResponse(
                        "Daftar event berhasil diambil",
                        paginatedData("#/components/schemas/Event"),
                    ),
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
                    {
                        name: "is_attended",
                        in: "query",
                        description:
                            "true = sudah hadir; false = belum hadir, termasuk pendaftar yang belum pernah di-check-in",
                        schema: { type: "boolean" },
                    },
                    ...paginationParams,
                ],
                responses: {
                    200: successResponse("Daftar pendaftaran berhasil diambil", {
                        $ref: "#/components/schemas/RegistrationListData",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                    422: errorResponse("Parameter query tidak valid"),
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
                    ...paginationParams,
                ],
                responses: {
                    200: successResponse(
                        "Daftar kehadiran peserta berhasil diambil",
                        paginatedData("#/components/schemas/Attendance"),
                    ),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                    422: errorResponse("Parameter query tidak valid"),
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
        "/internal/jobs/reminder-h1": {
            post: {
                tags: ["Internal Jobs"],
                summary: "[Internal Job] Kirim pengingat Telegram H-1 untuk event besok (WIB)",
                description:
                    "Dipicu harian oleh Cloud Scheduler dengan header `X-Internal-Job-Key`. Idempoten (mengisi `reminded_at` setelah berhasil kirim) dan tetap melanjutkan batch bila ada akun yang memblokir bot.",
                security: [{ InternalJobKey: [] }],
                responses: {
                    200: successResponse("Job pengingat H-1 selesai dijalankan", {
                        $ref: "#/components/schemas/TelegramJobSummary",
                    }),
                    401: errorResponse("Header X-Internal-Job-Key kosong atau tidak valid"),
                    503: errorResponse("INTERNAL_JOB_KEY belum diatur di server"),
                },
            },
        },
        "/internal/jobs/feedback-h1": {
            post: {
                tags: ["Internal Jobs"],
                summary: "[Internal Job] Kirim permintaan feedback H+1 untuk peserta yang hadir",
                description:
                    "Dipicu harian oleh Cloud Scheduler dengan header `X-Internal-Job-Key`. Hanya mengirim ke peserta yang hadir (`is_attended = true`) pada event kemarin (WIB), idempoten, dan membuka jendela balasan feedback 48 jam.",
                security: [{ InternalJobKey: [] }],
                responses: {
                    200: successResponse("Job permintaan feedback H+1 selesai dijalankan", {
                        $ref: "#/components/schemas/TelegramJobSummary",
                    }),
                    401: errorResponse("Header X-Internal-Job-Key kosong atau tidak valid"),
                    503: errorResponse("INTERNAL_JOB_KEY belum diatur di server"),
                },
            },
        },
        "/dashboard/summary": {
            get: {
                tags: ["Dashboard & Feedbacks"],
                summary:
                    "[Admin] Ringkasan KPI, perbandingan lokasi, tren bulanan, & performa event",
                description:
                    "Mengagregasi event aktif (mengecualikan status `draft` dan `cancelled`) dengan filter opsional lokasi, rentang tanggal WIB, tema, dan kolaborator (`collaborator=none` untuk event mandiri). Feedback `unclassified` (`sentiment = null`) dikecualikan dari penyebut `positive_feedback_rate`.",
                security: adminSecurity,
                parameters: [
                    {
                        name: "location_type",
                        in: "query",
                        required: false,
                        schema: {
                            type: "string",
                            enum: ["all", ...LOCATION_TYPES],
                            default: "all",
                        },
                    },
                    {
                        name: "start_date",
                        in: "query",
                        required: false,
                        description: "Tanggal mulai inklusif dalam WIB (YYYY-MM-DD)",
                        schema: { type: "string", format: "date", example: "2026-01-01" },
                    },
                    {
                        name: "end_date",
                        in: "query",
                        required: false,
                        description: "Tanggal akhir inklusif dalam WIB (YYYY-MM-DD)",
                        schema: { type: "string", format: "date", example: "2026-12-31" },
                    },
                    {
                        name: "theme",
                        in: "query",
                        required: false,
                        description:
                            "Filter tema event (pencocokan persis, case-insensitive), mis. `shop` tidak ikut mencocokkan `workshop_tasting`",
                        schema: { type: "string", minLength: 1, maxLength: 120 },
                    },
                    {
                        name: "collaborator",
                        in: "query",
                        required: false,
                        description:
                            "Filter kolaborator mitra (case-insensitive) atau `none` untuk event mandiri tanpa kolaborator",
                        schema: { type: "string", minLength: 1, maxLength: 200 },
                    },
                ],
                responses: {
                    200: successResponse("Ringkasan performa event berhasil diambil", {
                        $ref: "#/components/schemas/DashboardSummaryData",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    422: errorResponse("Parameter query filter dashboard tidak valid"),
                },
            },
        },
        "/feedbacks": {
            get: {
                tags: ["Dashboard & Feedbacks"],
                summary: "[Admin] Daftar feedback peserta & ringkasan sentimen",
                description:
                    "Mengembalikan ringkasan sentimen (`positive`, `negative`, `unclassified`, `positive_feedback_rate`) beserta daftar ulasan berpaginasi. Mendukung filter dashboard opsional (`location_type`, `start_date`, `end_date`, `theme`, `collaborator`) dengan aturan event aktif & rentang tanggal WIB yang sama dengan `GET /dashboard/summary`; saat salah satu filter dashboard dikirim, `summary` dan `items` sama-sama mengikuti filter tersebut.",
                security: adminSecurity,
                parameters: [
                    {
                        name: "event_id",
                        in: "query",
                        required: false,
                        description: "Filter feedback berdasarkan ID event",
                        schema: { type: "string", minLength: 1, maxLength: 100 },
                    },
                    {
                        name: "sentiment",
                        in: "query",
                        required: false,
                        description:
                            "Filter label sentimen (`positive`, `negative`, atau `unclassified` untuk feedback dengan `sentiment = null`)",
                        schema: { type: "string", enum: SENTIMENT_FILTERS },
                    },
                    {
                        name: "location_type",
                        in: "query",
                        required: false,
                        description:
                            "Filter tipe lokasi event (`all` untuk seluruh event aktif tanpa `draft`/`cancelled`, atau nilai lokasi spesifik)",
                        schema: {
                            type: "string",
                            enum: ["all", ...LOCATION_TYPES],
                        },
                    },
                    {
                        name: "start_date",
                        in: "query",
                        required: false,
                        description: "Tanggal mulai jadwal event inklusif dalam WIB (YYYY-MM-DD)",
                        schema: { type: "string", format: "date", example: "2026-01-01" },
                    },
                    {
                        name: "end_date",
                        in: "query",
                        required: false,
                        description: "Tanggal akhir jadwal event inklusif dalam WIB (YYYY-MM-DD)",
                        schema: { type: "string", format: "date", example: "2026-12-31" },
                    },
                    {
                        name: "theme",
                        in: "query",
                        required: false,
                        description:
                            "Filter tema event (pencocokan persis, case-insensitive), mis. `shop` tidak ikut mencocokkan `workshop_tasting`",
                        schema: { type: "string", minLength: 1, maxLength: 120 },
                    },
                    {
                        name: "collaborator",
                        in: "query",
                        required: false,
                        description:
                            "Filter kolaborator mitra (case-insensitive) atau `none` untuk event mandiri tanpa kolaborator",
                        schema: { type: "string", minLength: 1, maxLength: 200 },
                    },
                    ...paginationParams,
                ],
                responses: {
                    200: successResponse("Daftar feedback berhasil diambil", {
                        $ref: "#/components/schemas/FeedbackListData",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    422: errorResponse("Parameter query feedback tidak valid"),
                },
            },
        },
        "/events/{eventId}/feedbacks": {
            get: {
                tags: ["Dashboard & Feedbacks"],
                summary: "[Admin] Daftar feedback peserta & ringkasan sentimen untuk satu event",
                security: adminSecurity,
                parameters: [
                    { $ref: "#/components/parameters/EventIdParam" },
                    {
                        name: "sentiment",
                        in: "query",
                        required: false,
                        schema: { type: "string", enum: SENTIMENT_FILTERS },
                    },
                    ...paginationParams,
                ],
                responses: {
                    200: successResponse("Daftar feedback berhasil diambil", {
                        $ref: "#/components/schemas/FeedbackListData",
                    }),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                    422: errorResponse("Parameter path atau query feedback tidak valid"),
                },
            },
        },
        "/events/{eventId}/promo-drafts": {
            get: {
                tags: ["Promo Drafts"],
                summary: "[Admin] Ambil riwayat draft promosi event beserta signed URL 15 menit",
                security: adminSecurity,
                parameters: [{ $ref: "#/components/parameters/EventIdParam" }, ...paginationParams],
                responses: {
                    200: successResponse(
                        "Riwayat draft promosi berhasil diambil",
                        paginatedData("#/components/schemas/PromoDraft"),
                    ),
                    401: errorResponse("Autentikasi admin diperlukan"),
                    404: errorResponse("Event tidak ditemukan"),
                    422: errorResponse("Parameter query tidak valid"),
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

export const ErrorCode = {
    BAD_REQUEST: "BAD_REQUEST",
    UNAUTHORIZED: "UNAUTHORIZED",
    FORBIDDEN: "FORBIDDEN",
    NOT_FOUND: "NOT_FOUND",
    DUPLICATE_REGISTRATION: "DUPLICATE_REGISTRATION",
    VALIDATION_ERROR: "VALIDATION_ERROR",
    RATE_LIMIT_EXCEEDED: "RATE_LIMIT_EXCEEDED",
    GENERATE_LIMIT_EXCEEDED: "GENERATE_LIMIT_EXCEEDED",
    AI_SERVICE_ERROR: "AI_SERVICE_ERROR",
    AI_SERVICE_UNAVAILABLE: "AI_SERVICE_UNAVAILABLE",
    AI_SERVICE_TIMEOUT: "AI_SERVICE_TIMEOUT",
    INTERNAL_SERVER_ERROR: "INTERNAL_SERVER_ERROR",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export interface ErrorDefinition {
    code: ErrorCode;
    status: number;
    message: string;
}

export const errors = {
    // General
    BAD_REQUEST: {
        code: ErrorCode.BAD_REQUEST,
        status: 400,
        message: "Permintaan tidak valid",
    },
    INVALID_JSON: {
        code: ErrorCode.BAD_REQUEST,
        status: 400,
        message: "Body request bukan JSON yang valid",
    },
    UNAUTHORIZED: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "Autentikasi diperlukan",
    },
    FORBIDDEN: {
        code: ErrorCode.FORBIDDEN,
        status: 403,
        message: "Akses tidak diizinkan",
    },
    ROUTE_NOT_FOUND: {
        code: ErrorCode.NOT_FOUND,
        status: 404,
        message: "Endpoint tidak ditemukan",
    },
    VALIDATION_ERROR: {
        code: ErrorCode.VALIDATION_ERROR,
        status: 422,
        message: "Data input tidak valid",
    },
    RATE_LIMIT_EXCEEDED: {
        code: ErrorCode.RATE_LIMIT_EXCEEDED,
        status: 429,
        message: "Terlalu banyak permintaan, coba lagi sebentar lagi",
    },
    INTERNAL_SERVER_ERROR: {
        code: ErrorCode.INTERNAL_SERVER_ERROR,
        status: 500,
        message: "Terjadi kesalahan internal pada server",
    },

    // Events
    EVENT_NOT_FOUND: {
        code: ErrorCode.NOT_FOUND,
        status: 404,
        message: "Event tidak ditemukan",
    },
    EVENT_HAS_REGISTRATIONS: {
        code: ErrorCode.BAD_REQUEST,
        status: 400,
        message: "Event tidak dapat dihapus karena sudah memiliki pendaftar",
    },

    // Registrations
    EVENT_NOT_OPEN: {
        code: ErrorCode.BAD_REQUEST,
        status: 400,
        message: "Pendaftaran hanya dibuka untuk event berstatus 'published'",
    },
    REGISTRATION_NOT_FOUND: {
        code: ErrorCode.NOT_FOUND,
        status: 404,
        message: "Pendaftaran tidak ditemukan pada event ini",
    },
    DUPLICATE_REGISTRATION: {
        code: ErrorCode.DUPLICATE_REGISTRATION,
        status: 409,
        message: "Kontak ini sudah terdaftar di event ini",
    },

    // Attendances
    EVENT_NOT_ACTIVE: {
        code: ErrorCode.BAD_REQUEST,
        status: 400,
        message: "Kehadiran tidak dapat dicatat untuk event berstatus 'draft' atau 'cancelled'",
    },
    ATTENDANCE_NOT_FOUND: {
        code: ErrorCode.NOT_FOUND,
        status: 404,
        message: "Data kehadiran belum tercatat untuk pendaftaran ini",
    },

    // Auth
    INVALID_CREDENTIALS: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "Email atau password admin tidak valid",
    },
    TOKEN_MISSING: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "Token autentikasi wajib disertakan pada header Authorization (Bearer)",
    },
    INVALID_TOKEN: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "Token autentikasi tidak valid",
    },
    TOKEN_EXPIRED: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "Token autentikasi sudah kedaluwarsa",
    },
    ADMIN_NOT_FOUND: {
        code: ErrorCode.NOT_FOUND,
        status: 404,
        message: "Akun admin tidak ditemukan",
    },
    JWT_SECRET_MISSING: {
        code: ErrorCode.INTERNAL_SERVER_ERROR,
        status: 500,
        message: "Konfigurasi JWT_SECRET belum diatur pada lingkungan produksi",
    },

    // Internal API Key
    INTERNAL_API_KEY_NOT_CONFIGURED: {
        code: ErrorCode.AI_SERVICE_UNAVAILABLE,
        status: 503,
        message: "Konfigurasi AI_INTERNAL_API_KEY belum diatur pada server",
    },
    INTERNAL_API_KEY_MISSING: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "API key internal wajib disertakan pada header x-api-key",
    },
    INVALID_INTERNAL_API_KEY: {
        code: ErrorCode.FORBIDDEN,
        status: 403,
        message: "API key internal tidak valid",
    },
    // AI Service
    AI_SERVICE_URL_MISSING: {
        code: ErrorCode.AI_SERVICE_UNAVAILABLE,
        status: 503,
        message: "Konfigurasi AI_SERVICE_URL belum diatur pada server",
    },
    AI_SERVICE_TIMEOUT: {
        code: ErrorCode.AI_SERVICE_TIMEOUT,
        status: 504,
        message: "Permintaan ke AI service melewati batas waktu tunggu",
    },
    AI_SERVICE_UNAVAILABLE: {
        code: ErrorCode.AI_SERVICE_UNAVAILABLE,
        status: 503,
        message: "Tidak dapat terhubung ke AI service",
    },
    AI_SERVICE_ERROR: {
        code: ErrorCode.AI_SERVICE_ERROR,
        status: 502,
        message: "AI service gagal memproses permintaan",
    },
    // Telegram
    INVALID_WEBHOOK_SECRET: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "Secret token webhook Telegram tidak valid",
    },
    TELEGRAM_BOT_UNCONFIGURED: {
        code: ErrorCode.AI_SERVICE_UNAVAILABLE,
        status: 503,
        message: "Konfigurasi Telegram bot belum lengkap",
    },

    // Internal Scheduler Jobs
    INTERNAL_JOB_KEY_NOT_CONFIGURED: {
        code: ErrorCode.AI_SERVICE_UNAVAILABLE,
        status: 503,
        message: "Konfigurasi INTERNAL_JOB_KEY belum diatur pada server",
    },
    INTERNAL_JOB_KEY_MISSING: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "Kunci job internal wajib disertakan pada header X-Internal-Job-Key",
    },
    INVALID_INTERNAL_JOB_KEY: {
        code: ErrorCode.UNAUTHORIZED,
        status: 401,
        message: "Kunci job internal pada header X-Internal-Job-Key tidak valid",
    },

    // Promo Drafts & Storage
    PROMO_DRAFT_NOT_FOUND: {
        code: ErrorCode.NOT_FOUND,
        status: 404,
        message: "Draft promosi tidak ditemukan",
    },
    PROMO_IMAGE_NOT_AVAILABLE: {
        code: ErrorCode.NOT_FOUND,
        status: 404,
        message: "Gambar promosi untuk rasio tersebut belum tersedia atau berstatus gagal",
    },
    PROMO_DAILY_LIMIT_EXCEEDED: {
        code: ErrorCode.GENERATE_LIMIT_EXCEEDED,
        status: 429,
        message:
            "Batas maksimal 10 draft promosi per event per hari (WIB) telah tercapai. Silakan coba lagi besok.",
    },
    PROMO_RETRY_LIMIT_EXCEEDED: {
        code: ErrorCode.GENERATE_LIMIT_EXCEEDED,
        status: 429,
        message: "Batas maksimal 3 kali percobaan ulang gambar untuk draft ini telah tercapai.",
    },
    PROMO_RETRY_INVALID_RATIO: {
        code: ErrorCode.VALIDATION_ERROR,
        status: 422,
        message: "Hanya rasio gambar berstatus gagal yang dapat diulang.",
    },
    STORAGE_UNAVAILABLE: {
        code: ErrorCode.AI_SERVICE_UNAVAILABLE,
        status: 503,
        message: "Layanan penyimpanan gambar sedang tidak tersedia",
    },
} as const satisfies Record<string, ErrorDefinition>;

export type ErrorKey = keyof typeof errors;

export interface ErrorDetail {
    field: string;
    reason: string;
}

export class AppError extends Error {
    readonly code: ErrorCode;
    readonly statusCode: number;
    readonly details?: ErrorDetail[];

    constructor(definition: ErrorDefinition, details?: ErrorDetail[]) {
        super(definition.message);
        this.name = "AppError";
        this.code = definition.code;
        this.statusCode = definition.status;
        this.details = details;
    }
}

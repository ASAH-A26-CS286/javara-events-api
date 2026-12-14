import { ChatChannel, EventStatus, ImageStatus, LocationType, Sentiment } from "@prisma/client";

/**
 * Enums stored in the database are re-exported straight from Prisma Client,
 * so `prisma/schema.prisma` stays the single source of truth.
 * Import enums from this file (not from "@prisma/client") across the app code.
 */
export { ChatChannel, EventStatus, ImageStatus, LocationType, Sentiment };

export const EVENT_STATUSES = Object.values(EventStatus);
export const LOCATION_TYPES = Object.values(LocationType);
export const SENTIMENTS = Object.values(Sentiment);
export const IMAGE_STATUSES = Object.values(ImageStatus);
export const CHAT_CHANNELS = Object.values(ChatChannel);

/**
 * Enums that are not stored as database enums, but whose values are
 * defined by the api-contract (v1.2). Do not change these values without
 * agreeing on it in the contract first.
 */

/** Feedback panel filter: sentiments + feedback that failed classification. */
export const SentimentFilter = {
    ...Sentiment,
    unclassified: "unclassified",
} as const;
export type SentimentFilter = (typeof SentimentFilter)[keyof typeof SentimentFilter];
export const SENTIMENT_FILTERS = Object.values(SentimentFilter);

/**
 * Status Telegram pendaftar untuk tabel admin:
 * linked = sudah tertaut (/start), pending = opt-in tetapi belum tertaut, none = tidak opt-in.
 */
export const TelegramStatus = {
    linked: "linked",
    pending: "pending",
    none: "none",
} as const;
export type TelegramStatus = (typeof TelegramStatus)[keyof typeof TelegramStatus];
export const TELEGRAM_STATUSES = Object.values(TelegramStatus);

/** Promotional image ratios. */
export const ImageRatio = {
    PORTRAIT_4_5: "4:5",
    STORY_9_16: "9:16",
} as const;
export type ImageRatio = (typeof ImageRatio)[keyof typeof ImageRatio];
export const IMAGE_RATIOS = Object.values(ImageRatio);

/** "Tanya Javara" chatbot intents. Values follow the contract and stay in Indonesian. */
export const ChatIntent = {
    tanya_event: "tanya_event",
    cara_daftar: "cara_daftar",
    info_javara: "info_javara",
    hubungi_admin: "hubungi_admin",
    di_luar_konteks: "di_luar_konteks",
} as const;
export type ChatIntent = (typeof ChatIntent)[keyof typeof ChatIntent];
export const CHAT_INTENTS = Object.values(ChatIntent);

/** `route` values in the `/chat` response. */
export const ChatRoute = {
    event_context: "event_context",
    template: "template",
    rag: "rag",
    escalate: "escalate",
    out_of_scope: "out_of_scope",
    clarification: "clarification",
} as const;
export type ChatRoute = (typeof ChatRoute)[keyof typeof ChatRoute];
export const CHAT_ROUTES = Object.values(ChatRoute);

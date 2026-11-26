-- CreateEnum
CREATE TYPE "LocationType" AS ENUM ('javara_store_kemang', 'partner_location');

-- CreateEnum
CREATE TYPE "EventStatus" AS ENUM ('draft', 'published', 'ongoing', 'completed', 'cancelled');

-- CreateEnum
CREATE TYPE "Sentiment" AS ENUM ('positif', 'negatif');

-- CreateEnum
CREATE TYPE "ImageStatus" AS ENUM ('pending', 'success', 'failed');

-- CreateEnum
CREATE TYPE "ChatChannel" AS ENUM ('web', 'telegram');

-- CreateTable
CREATE TABLE "events" (
    "id" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "theme" TEXT NOT NULL,
    "description" TEXT,
    "scheduled_at" TIMESTAMP(3) NOT NULL,
    "location_type" "LocationType" NOT NULL,
    "location_name" TEXT NOT NULL,
    "collaborator" TEXT,
    "target_participants" INTEGER NOT NULL,
    "status" "EventStatus" NOT NULL DEFAULT 'draft',
    "is_synthetic" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "registrations" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "user_name" TEXT NOT NULL,
    "user_contact" TEXT NOT NULL,
    "telegram_opt_in" BOOLEAN NOT NULL DEFAULT false,
    "telegram_link_token" TEXT,
    "reminded_at" TIMESTAMP(3),
    "feedback_requested_at" TIMESTAMP(3),
    "registered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendances" (
    "id" TEXT NOT NULL,
    "registration_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "is_attended" BOOLEAN NOT NULL DEFAULT false,
    "attended_at" TIMESTAMP(3),
    "marked_by" TEXT,

    CONSTRAINT "attendances_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "feedbacks" (
    "id" TEXT NOT NULL,
    "registration_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "feedback_text" TEXT NOT NULL,
    "sentiment" "Sentiment",
    "confidence" DOUBLE PRECISION,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "feedbacks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "promo_drafts" (
    "id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "event_snapshot" JSONB NOT NULL,
    "attempt" INTEGER NOT NULL DEFAULT 1,
    "caption_original" TEXT NOT NULL,
    "caption" TEXT NOT NULL,
    "caption_model_used" TEXT NOT NULL,
    "caption_fallback_used" BOOLEAN NOT NULL DEFAULT false,
    "caption_latency_ms" INTEGER,
    "image_4x5_path" TEXT,
    "image_4x5_status" "ImageStatus" NOT NULL DEFAULT 'pending',
    "image_4x5_error_code" TEXT,
    "image_4x5_model_used" TEXT,
    "image_4x5_fallback_used" BOOLEAN NOT NULL DEFAULT false,
    "image_9x16_path" TEXT,
    "image_9x16_status" "ImageStatus" NOT NULL DEFAULT 'pending',
    "image_9x16_error_code" TEXT,
    "image_9x16_model_used" TEXT,
    "image_9x16_fallback_used" BOOLEAN NOT NULL DEFAULT false,
    "image_latency_ms" INTEGER,
    "image_retry_count" INTEGER NOT NULL DEFAULT 0,
    "request_id" TEXT,
    "created_by" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "promo_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admins" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "admins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "telegram_links" (
    "id" TEXT NOT NULL,
    "registration_id" TEXT NOT NULL,
    "chat_id" TEXT NOT NULL,
    "telegram_username" TEXT,
    "awaiting_feedback" BOOLEAN NOT NULL DEFAULT false,
    "feedback_expires_at" TIMESTAMP(3),
    "linked_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "telegram_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "chat_logs" (
    "id" TEXT NOT NULL,
    "channel" "ChatChannel" NOT NULL,
    "session_id" TEXT NOT NULL,
    "telegram_chat_id" TEXT,
    "event_id" TEXT,
    "message" TEXT NOT NULL,
    "reply" TEXT,
    "intent" TEXT,
    "confidence" DOUBLE PRECISION,
    "is_confident" BOOLEAN,
    "route" TEXT,
    "model_used" TEXT,
    "fallback_used" BOOLEAN NOT NULL DEFAULT false,
    "escalate_to_admin" BOOLEAN NOT NULL DEFAULT false,
    "latency_ms" INTEGER,
    "error_code" TEXT,
    "request_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "chat_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "events_status_scheduled_at_idx" ON "events"("status", "scheduled_at");

-- CreateIndex
CREATE INDEX "events_location_type_idx" ON "events"("location_type");

-- CreateIndex
CREATE INDEX "events_theme_idx" ON "events"("theme");

-- CreateIndex
CREATE UNIQUE INDEX "registrations_telegram_link_token_key" ON "registrations"("telegram_link_token");

-- CreateIndex
CREATE INDEX "registrations_event_id_idx" ON "registrations"("event_id");

-- CreateIndex
CREATE UNIQUE INDEX "registrations_event_id_user_contact_key" ON "registrations"("event_id", "user_contact");

-- CreateIndex
CREATE UNIQUE INDEX "attendances_registration_id_key" ON "attendances"("registration_id");

-- CreateIndex
CREATE INDEX "attendances_event_id_is_attended_idx" ON "attendances"("event_id", "is_attended");

-- CreateIndex
CREATE UNIQUE INDEX "feedbacks_registration_id_key" ON "feedbacks"("registration_id");

-- CreateIndex
CREATE INDEX "feedbacks_event_id_sentiment_idx" ON "feedbacks"("event_id", "sentiment");

-- CreateIndex
CREATE INDEX "promo_drafts_event_id_created_at_idx" ON "promo_drafts"("event_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "admins_email_key" ON "admins"("email");

-- CreateIndex
CREATE UNIQUE INDEX "telegram_links_registration_id_key" ON "telegram_links"("registration_id");

-- CreateIndex
CREATE INDEX "telegram_links_chat_id_awaiting_feedback_idx" ON "telegram_links"("chat_id", "awaiting_feedback");

-- CreateIndex
CREATE INDEX "chat_logs_channel_created_at_idx" ON "chat_logs"("channel", "created_at");

-- CreateIndex
CREATE INDEX "chat_logs_session_id_idx" ON "chat_logs"("session_id");

-- AddForeignKey
ALTER TABLE "registrations" ADD CONSTRAINT "registrations_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "registrations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendances" ADD CONSTRAINT "attendances_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedbacks" ADD CONSTRAINT "feedbacks_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "registrations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "feedbacks" ADD CONSTRAINT "feedbacks_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promo_drafts" ADD CONSTRAINT "promo_drafts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "promo_drafts" ADD CONSTRAINT "promo_drafts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "admins"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "telegram_links" ADD CONSTRAINT "telegram_links_registration_id_fkey" FOREIGN KEY ("registration_id") REFERENCES "registrations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "chat_logs" ADD CONSTRAINT "chat_logs_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

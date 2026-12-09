import crypto from "node:crypto";
import { ChatChannel } from "@prisma/client";
import { env } from "../config/env";
import { AppError, errors } from "../constants/errors";
import { prisma } from "../lib/prisma";

export interface TelegramUpdatePayload {
    update_id: number;
    message?: {
        message_id?: number;
        from?: {
            id: number;
            username?: string | null;
            first_name?: string | null;
        };
        chat: {
            id: number;
            type?: string;
            username?: string | null;
        };
        text?: string;
    };
}

export function verifyTelegramWebhookSecret(providedSecret: string | undefined): void {
    const expectedSecret = env.telegramWebhookSecret;
    // Fail-closed: tanpa secret, siapa pun bisa mengirim update palsu (mis. /stop atas nama chat lain).
    if (!expectedSecret) {
        throw new AppError(errors.TELEGRAM_BOT_UNCONFIGURED);
    }

    if (!providedSecret) {
        throw new AppError(errors.INVALID_WEBHOOK_SECRET);
    }

    const expectedBuf = Buffer.from(expectedSecret, "utf8");
    const providedBuf = Buffer.from(providedSecret, "utf8");

    if (expectedBuf.length !== providedBuf.length) {
        throw new AppError(errors.INVALID_WEBHOOK_SECRET);
    }

    if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        throw new AppError(errors.INVALID_WEBHOOK_SECRET);
    }
}

async function sendTelegramReply(chatId: string, text: string): Promise<void> {
    if (!env.telegramBotToken) {
        return;
    }

    const url = `https://api.telegram.org/bot${env.telegramBotToken}/sendMessage`;
    const response = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
            chat_id: chatId,
            text,
        }),
    });

    if (!response.ok) {
        console.error("Telegram sendMessage failed:", response.status, await response.text());
    }
}

async function recordTelegramChatLog(params: {
    chatId: string;
    eventId?: string | null;
    message: string;
    reply: string;
    route: string;
}) {
    try {
        await prisma.chatLog.create({
            data: {
                channel: ChatChannel.telegram,
                sessionId: `tg:${params.chatId}`,
                telegramChatId: params.chatId,
                eventId: params.eventId ?? null,
                message: params.message,
                reply: params.reply,
                route: params.route,
                isConfident: true,
            },
        });
    } catch (err) {
        console.error("Failed to write Telegram ChatLog:", err);
    }
}

async function handleStartCommand(chatId: string, username: string | null, token?: string) {
    if (!token) {
        const reply =
            "Halo! Selamat datang di Javara Events Bot. Gunakan tautan pendaftaran yang memuat token /start untuk menghubungkan akun pendaftaran event Anda, atau kirim /stop untuk berhenti menerima notifikasi.";
        await sendTelegramReply(chatId, reply);
        await recordTelegramChatLog({
            chatId,
            message: "/start",
            reply,
            route: "telegram_start_no_token",
        });
        return { action: "start_missing_token", linked: false };
    }

    const registration = await prisma.registration.findUnique({
        where: { telegramLinkToken: token },
        include: {
            event: {
                select: { id: true, title: true },
            },
        },
    });

    if (!registration) {
        const reply =
            "Tautan aktivasi tidak valid atau sudah digunakan. Silakan periksa kembali tautan pendaftaran event Anda.";
        await sendTelegramReply(chatId, reply);
        await recordTelegramChatLog({
            chatId,
            message: `/start ${token}`,
            reply,
            route: "telegram_start_invalid_token",
        });
        return { action: "start_invalid_token", linked: false };
    }

    if (!registration.telegramOptIn) {
        const reply =
            "Pendaftaran ini belum mengaktifkan opt-in notifikasi Telegram. Silakan hubungi panitia Javara jika ingin mengaktifkannya.";
        await sendTelegramReply(chatId, reply);
        await recordTelegramChatLog({
            chatId,
            eventId: registration.eventId,
            message: `/start ${token}`,
            reply,
            route: "telegram_start_opt_in_disabled",
        });
        return { action: "start_opt_in_disabled", linked: false };
    }

    await prisma.$transaction(async (tx) => {
        await tx.telegramLink.upsert({
            where: { registrationId: registration.id },
            create: {
                registrationId: registration.id,
                chatId,
                telegramUsername: username,
                awaitingFeedback: false,
                feedbackExpiresAt: null,
            },
            update: {
                chatId,
                telegramUsername: username,
                awaitingFeedback: false,
                feedbackExpiresAt: null,
            },
        });

        await tx.registration.update({
            where: { id: registration.id },
            data: { telegramLinkToken: null },
        });
    });

    const reply = `Akun Anda (${registration.userName}) berhasil terhubung dengan pendaftaran event "${registration.event.title}". Anda akan menerima pengingat dan undangan ulasan di chat ini.`;
    await sendTelegramReply(chatId, reply);
    await recordTelegramChatLog({
        chatId,
        eventId: registration.eventId,
        message: `/start ${token}`,
        reply,
        route: "telegram_linked",
    });

    return {
        action: "linked",
        linked: true,
        registration_id: registration.id,
        event_id: registration.eventId,
    };
}

async function handleStopCommand(chatId: string) {
    const deleted = await prisma.telegramLink.deleteMany({
        where: { chatId },
    });

    const reply =
        deleted.count > 0
            ? "Notifikasi Telegram Javara Events telah dihentikan dan tautan chat Anda sudah dihapus. Kirim /start <token> kapan saja jika ingin menghubungkan kembali."
            : "Tidak ada tautan notifikasi Telegram aktif yang terdaftar untuk chat ini.";

    await sendTelegramReply(chatId, reply);
    await recordTelegramChatLog({
        chatId,
        message: "/stop",
        reply,
        route: "telegram_stop",
    });

    return {
        action: "stopped",
        unlinked_count: deleted.count,
    };
}

export async function processTelegramWebhook(payload: TelegramUpdatePayload) {
    const msg = payload.message;
    if (!msg || typeof msg.text !== "string") {
        return { ignored: true, reason: "no_text_message" };
    }

    const chatId = String(msg.chat.id);
    const text = msg.text.trim();
    const rawUsername = msg.from?.username ?? msg.chat.username ?? null;
    const username = rawUsername ? rawUsername.trim().replace(/^@/, "") : null;

    if (text === "/stop" || text.startsWith("/stop@")) {
        return handleStopCommand(chatId);
    }

    if (text === "/start" || text.startsWith("/start ")) {
        const parts = text.split(/\s+/);
        const token = parts[1]?.trim();
        return handleStartCommand(chatId, username, token);
    }

    const activeLink = await prisma.telegramLink.findFirst({
        where: { chatId },
        select: { registrationId: true },
    });

    const reply = activeLink
        ? "Pesan diterima. Saat ini bot menangani aktivasi (/start) dan penghentian notifikasi (/stop)."
        : "Silakan mulai dengan /start <token> dari pendaftaran event Anda atau /stop untuk berhenti.";

    await sendTelegramReply(chatId, reply);
    await recordTelegramChatLog({
        chatId,
        message: text,
        reply,
        route: "telegram_fallback",
    });

    return { ignored: false, action: "handled_message" };
}

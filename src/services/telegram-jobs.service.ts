import { EventStatus } from "../constants/enums";
import { prisma } from "../lib/prisma";
import { TelegramSendResult, sendTelegramMessage } from "./telegram.service";

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
export const FEEDBACK_WINDOW_HOURS = 48;
const FEEDBACK_WINDOW_MS = FEEDBACK_WINDOW_HOURS * 60 * 60 * 1000;

export const REMINDER_ELIGIBLE_EVENT_STATUSES: readonly EventStatus[] = [
    EventStatus.published,
    EventStatus.ongoing,
];

export const FEEDBACK_ELIGIBLE_EVENT_STATUSES: readonly EventStatus[] = [
    EventStatus.published,
    EventStatus.ongoing,
    EventStatus.completed,
];

const INDONESIAN_MONTHS = [
    "Januari",
    "Februari",
    "Maret",
    "April",
    "Mei",
    "Juni",
    "Juli",
    "Agustus",
    "September",
    "Oktober",
    "November",
    "Desember",
];

export interface ReminderCandidate {
    registrationId: string;
    userName: string;
    chatId: string;
    event: {
        id: string;
        title: string;
        scheduledAt: Date;
        locationName: string;
    };
}

export interface FeedbackRequestCandidate {
    registrationId: string;
    telegramLinkId: string;
    userName: string;
    chatId: string;
    event: {
        id: string;
        title: string;
        scheduledAt: Date;
    };
}

export interface TelegramJobErrorItem {
    registration_id: string;
    chat_id: string;
    blocked: boolean;
    reason: string;
}

export interface TelegramJobSummary {
    target_date_wib: string;
    total_eligible: number;
    sent: number;
    failed: number;
    errors: TelegramJobErrorItem[];
}

export interface TelegramJobDependencies {
    now?: () => Date;
    sendMessage?: (chatId: string, text: string) => Promise<TelegramSendResult>;
    findReminderCandidates?: (range: {
        startUtc: Date;
        endUtc: Date;
    }) => Promise<ReminderCandidate[]>;
    markReminded?: (registrationId: string, remindedAt: Date) => Promise<void>;
    findFeedbackCandidates?: (range: {
        startUtc: Date;
        endUtc: Date;
    }) => Promise<FeedbackRequestCandidate[]>;
    markFeedbackRequested?: (args: {
        registrationId: string;
        telegramLinkId: string;
        requestedAt: Date;
        expiresAt: Date;
    }) => Promise<void>;
}

/**
 * Hitung rentang UTC [startUtc, endUtc) untuk satu hari kalender WIB (UTC+7)
 * dengan offset hari dari `now` (+1 untuk besok / H-1, -1 untuk kemarin / H+1).
 */
export function getWibDayRangeWithOffset(
    now: Date,
    dayOffset: number,
): { dateWib: string; startUtc: Date; endUtc: Date } {
    const wibNow = new Date(now.getTime() + WIB_OFFSET_MS);
    const targetUtcMidnight = Date.UTC(
        wibNow.getUTCFullYear(),
        wibNow.getUTCMonth(),
        wibNow.getUTCDate() + dayOffset,
    );
    const nextUtcMidnight = Date.UTC(
        wibNow.getUTCFullYear(),
        wibNow.getUTCMonth(),
        wibNow.getUTCDate() + dayOffset + 1,
    );

    const targetDate = new Date(targetUtcMidnight);
    const year = targetDate.getUTCFullYear();
    const month = String(targetDate.getUTCMonth() + 1).padStart(2, "0");
    const day = String(targetDate.getUTCDate()).padStart(2, "0");

    return {
        dateWib: `${year}-${month}-${day}`,
        startUtc: new Date(targetUtcMidnight - WIB_OFFSET_MS),
        endUtc: new Date(nextUtcMidnight - WIB_OFFSET_MS),
    };
}

export function formatEventScheduleWib(date: Date): string {
    const wib = new Date(date.getTime() + WIB_OFFSET_MS);
    const day = wib.getUTCDate();
    const monthName = INDONESIAN_MONTHS[wib.getUTCMonth()] ?? "";
    const year = wib.getUTCFullYear();
    const hours = String(wib.getUTCHours()).padStart(2, "0");
    const minutes = String(wib.getUTCMinutes()).padStart(2, "0");
    return `${day} ${monthName} ${year}, ${hours}:${minutes} WIB`;
}

async function defaultFindReminderCandidates(range: {
    startUtc: Date;
    endUtc: Date;
}): Promise<ReminderCandidate[]> {
    const rows = await prisma.registration.findMany({
        where: {
            telegramOptIn: true,
            remindedAt: null,
            telegramLink: { isNot: null },
            event: {
                status: { in: [...REMINDER_ELIGIBLE_EVENT_STATUSES] },
                scheduledAt: {
                    gte: range.startUtc,
                    lt: range.endUtc,
                },
            },
        },
        select: {
            id: true,
            userName: true,
            telegramLink: {
                select: { chatId: true },
            },
            event: {
                select: {
                    id: true,
                    title: true,
                    scheduledAt: true,
                    locationName: true,
                },
            },
        },
        orderBy: [{ event: { scheduledAt: "asc" } }, { registeredAt: "asc" }],
    });

    const candidates: ReminderCandidate[] = [];
    for (const row of rows) {
        if (!row.telegramLink) continue;
        candidates.push({
            registrationId: row.id,
            userName: row.userName,
            chatId: row.telegramLink.chatId,
            event: row.event,
        });
    }
    return candidates;
}

async function defaultMarkReminded(registrationId: string, remindedAt: Date): Promise<void> {
    await prisma.registration.update({
        where: { id: registrationId },
        data: { remindedAt },
    });
}

async function defaultFindFeedbackCandidates(range: {
    startUtc: Date;
    endUtc: Date;
}): Promise<FeedbackRequestCandidate[]> {
    const rows = await prisma.registration.findMany({
        where: {
            telegramOptIn: true,
            feedbackRequestedAt: null,
            feedback: { is: null },
            attendance: { is: { isAttended: true } },
            telegramLink: { isNot: null },
            event: {
                status: { in: [...FEEDBACK_ELIGIBLE_EVENT_STATUSES] },
                scheduledAt: {
                    gte: range.startUtc,
                    lt: range.endUtc,
                },
            },
        },
        select: {
            id: true,
            userName: true,
            telegramLink: {
                select: {
                    id: true,
                    chatId: true,
                },
            },
            event: {
                select: {
                    id: true,
                    title: true,
                    scheduledAt: true,
                },
            },
        },
        orderBy: [{ event: { scheduledAt: "asc" } }, { registeredAt: "asc" }],
    });

    const candidates: FeedbackRequestCandidate[] = [];
    for (const row of rows) {
        if (!row.telegramLink) continue;
        candidates.push({
            registrationId: row.id,
            telegramLinkId: row.telegramLink.id,
            userName: row.userName,
            chatId: row.telegramLink.chatId,
            event: row.event,
        });
    }
    return candidates;
}

async function defaultMarkFeedbackRequested(args: {
    registrationId: string;
    telegramLinkId: string;
    requestedAt: Date;
    expiresAt: Date;
}): Promise<void> {
    await prisma.$transaction(async (tx) => {
        await tx.registration.update({
            where: { id: args.registrationId },
            data: { feedbackRequestedAt: args.requestedAt },
        });

        await tx.telegramLink.update({
            where: { id: args.telegramLinkId },
            data: {
                awaitingFeedback: true,
                feedbackExpiresAt: args.expiresAt,
            },
        });
    });
}

/**
 * Job harian pengingat H-1 (WBS 4.7.7):
 * Mengirim pengingat ke peserta yang opt-in & tertaut untuk event besok (WIB).
 * Idempoten (reminded_at != null dilewati) dan tahan kegagalan satu akun (mis. 403 bot diblokir).
 */
export async function runReminderH1Job(
    deps: TelegramJobDependencies = {},
): Promise<TelegramJobSummary> {
    const now = (deps.now ?? (() => new Date()))();
    const sendMessage = deps.sendMessage ?? sendTelegramMessage;
    const findCandidates = deps.findReminderCandidates ?? defaultFindReminderCandidates;
    const markReminded = deps.markReminded ?? defaultMarkReminded;

    const range = getWibDayRangeWithOffset(now, 1);
    const candidates = await findCandidates({
        startUtc: range.startUtc,
        endUtc: range.endUtc,
    });

    let sent = 0;
    let failed = 0;
    const jobErrors: TelegramJobErrorItem[] = [];

    for (const candidate of candidates) {
        const scheduleText = formatEventScheduleWib(candidate.event.scheduledAt);
        const message =
            `Halo ${candidate.userName}! Pengingat H-1 untuk event Javara besok:\n\n` +
            `Acara: ${candidate.event.title}\n` +
            `Waktu: ${scheduleText}\n` +
            `Lokasi: ${candidate.event.locationName}\n\n` +
            `Sampai jumpa di lokasi! Kirim /stop jika ingin berhenti menerima notifikasi Telegram.`;

        const sendResult = await sendMessage(candidate.chatId, message);
        if (sendResult.ok) {
            await markReminded(candidate.registrationId, now);
            sent += 1;
        } else {
            failed += 1;
            const reason = sendResult.description ?? "Gagal mengirim pesan Telegram";
            console.warn(
                `[Jobs:reminder-h1] Gagal kirim ke registration=${candidate.registrationId} chat_id=${candidate.chatId} blocked=${sendResult.blocked}: ${reason}`,
            );
            jobErrors.push({
                registration_id: candidate.registrationId,
                chat_id: candidate.chatId,
                blocked: sendResult.blocked,
                reason,
            });
        }
    }

    return {
        target_date_wib: range.dateWib,
        total_eligible: candidates.length,
        sent,
        failed,
        errors: jobErrors,
    };
}

/**
 * Job harian permintaan feedback H+1 (WBS 4.7.8):
 * Mengirim permintaan ulasan HANYA ke peserta yang hadir (is_attended = true) pada event kemarin (WIB),
 * menandai awaiting_feedback = true selama 48 jam, idempoten, dan tahan error per peserta.
 */
export async function runFeedbackH1Job(
    deps: TelegramJobDependencies = {},
): Promise<TelegramJobSummary> {
    const now = (deps.now ?? (() => new Date()))();
    const sendMessage = deps.sendMessage ?? sendTelegramMessage;
    const findCandidates = deps.findFeedbackCandidates ?? defaultFindFeedbackCandidates;
    const markFeedbackRequested = deps.markFeedbackRequested ?? defaultMarkFeedbackRequested;

    const range = getWibDayRangeWithOffset(now, -1);
    const expiresAt = new Date(now.getTime() + FEEDBACK_WINDOW_MS);
    const candidates = await findCandidates({
        startUtc: range.startUtc,
        endUtc: range.endUtc,
    });

    let sent = 0;
    let failed = 0;
    const jobErrors: TelegramJobErrorItem[] = [];

    for (const candidate of candidates) {
        const message =
            `Halo ${candidate.userName}! Terima kasih telah menghadiri event "${candidate.event.title}" kemarin.\n\n` +
            `Bagaimana pengalaman Anda mengikuti acara ini? Silakan balas pesan ini langsung dalam ${FEEDBACK_WINDOW_HOURS} jam ke depan untuk menyampaikan ulasan atau saran bagi Javara.`;

        const sendResult = await sendMessage(candidate.chatId, message);
        if (sendResult.ok) {
            await markFeedbackRequested({
                registrationId: candidate.registrationId,
                telegramLinkId: candidate.telegramLinkId,
                requestedAt: now,
                expiresAt,
            });
            sent += 1;
        } else {
            failed += 1;
            const reason = sendResult.description ?? "Gagal mengirim pesan Telegram";
            console.warn(
                `[Jobs:feedback-h1] Gagal kirim ke registration=${candidate.registrationId} chat_id=${candidate.chatId} blocked=${sendResult.blocked}: ${reason}`,
            );
            jobErrors.push({
                registration_id: candidate.registrationId,
                chat_id: candidate.chatId,
                blocked: sendResult.blocked,
                reason,
            });
        }
    }

    return {
        target_date_wib: range.dateWib,
        total_eligible: candidates.length,
        sent,
        failed,
        errors: jobErrors,
    };
}

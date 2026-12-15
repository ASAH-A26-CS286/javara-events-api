import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { EventStatus } from "../constants/enums";
import { AppError, errors } from "../constants/errors";
import { PaginationQuery, paginate, toSkipTake } from "../lib/pagination";

export interface CreateRegistrationInput {
    user_name: string;
    user_contact: string;
    telegram_opt_in: boolean;
}

export interface ListRegistrationsQuery extends PaginationQuery {
    search?: string;
    telegram_opt_in?: boolean;
}

function normalizeUserContact(raw: string): string {
    const trimmed = raw.trim();
    if (trimmed.includes("@")) {
        return trimmed.toLowerCase();
    }
    return trimmed.replace(/[\s\-()]/g, "");
}

function buildTelegramDeepLink(token: string | null): string | null {
    if (!token || !env.telegramBotUsername) {
        return null;
    }
    return `https://t.me/${env.telegramBotUsername}?start=${token}`;
}

const registrationTelegramLinkInclude = {
    telegramLink: {
        select: { id: true },
    },
} as const;

interface RegistrationRecord {
    id: string;
    eventId: string;
    userName: string;
    userContact: string;
    telegramOptIn: boolean;
    telegramLinkToken: string | null;
    telegramLink?: { id: string } | null;
    remindedAt: Date | null;
    feedbackRequestedAt: Date | null;
    registeredAt: Date;
}

/**
 * Bentuk pendaftaran untuk endpoint list/detail. Token penautan Telegram sengaja tidak disertakan:
 * siapa pun yang memegang token bisa menautkan chat Telegram-nya ke pendaftaran ini lewat /start.
 */
export function serializeRegistration(reg: RegistrationRecord) {
    return {
        id: reg.id,
        event_id: reg.eventId,
        user_name: reg.userName,
        user_contact: reg.userContact,
        telegram_opt_in: reg.telegramOptIn,
        telegram_linked: Boolean(reg.telegramLink),
        reminded_at: reg.remindedAt,
        feedback_requested_at: reg.feedbackRequestedAt,
        registered_at: reg.registeredAt,
    };
}

/** Bentuk respons POST pendaftaran: satu-satunya tempat token & deep link dikirim, yaitu ke pendaftar sendiri. */
export function serializeCreatedRegistration(reg: RegistrationRecord) {
    return {
        ...serializeRegistration(reg),
        telegram_link_token: reg.telegramLinkToken,
        telegram_deep_link: buildTelegramDeepLink(reg.telegramLinkToken),
    };
}

export async function createRegistration(eventId: string, input: CreateRegistrationInput) {
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        select: {
            id: true,
            title: true,
            status: true,
        },
    });

    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    if (event.status !== EventStatus.published) {
        throw new AppError(errors.EVENT_NOT_OPEN);
    }

    const normalizedContact = normalizeUserContact(input.user_contact);

    const existing = await prisma.registration.findUnique({
        where: {
            eventId_userContact: {
                eventId,
                userContact: normalizedContact,
            },
        },
        select: { id: true },
    });

    if (existing) {
        throw new AppError(errors.DUPLICATE_REGISTRATION);
    }

    const telegramLinkToken = input.telegram_opt_in ? crypto.randomBytes(16).toString("hex") : null;

    try {
        const created = await prisma.registration.create({
            data: {
                eventId,
                userName: input.user_name.trim(),
                userContact: normalizedContact,
                telegramOptIn: input.telegram_opt_in,
                telegramLinkToken,
            },
        });

        return serializeCreatedRegistration(created);
    } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
            throw new AppError(errors.DUPLICATE_REGISTRATION);
        }
        throw err;
    }
}

export async function listRegistrationsByEvent(eventId: string, query: ListRegistrationsQuery) {
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        select: { id: true },
    });

    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    const where: Prisma.RegistrationWhereInput = { eventId };

    if (typeof query.telegram_opt_in === "boolean") {
        where.telegramOptIn = query.telegram_opt_in;
    }

    if (query.search && query.search.trim().length > 0) {
        const keyword = query.search.trim();
        where.OR = [
            { userName: { contains: keyword, mode: "insensitive" } },
            { userContact: { contains: keyword, mode: "insensitive" } },
        ];
    }

    const [totalItems, registrations] = await Promise.all([
        prisma.registration.count({ where }),
        prisma.registration.findMany({
            where,
            include: registrationTelegramLinkInclude,
            // `id` sebagai tie-breaker agar urutan antar-halaman stabil saat registeredAt sama.
            orderBy: [{ registeredAt: "desc" }, { id: "asc" }],
            ...toSkipTake(query),
        }),
    ]);

    return paginate(registrations.map(serializeRegistration), query, totalItems);
}

export async function getRegistrationById(eventId: string, registrationId: string) {
    const registration = await prisma.registration.findFirst({
        where: {
            id: registrationId,
            eventId,
        },
        include: registrationTelegramLinkInclude,
    });

    if (!registration) {
        throw new AppError(errors.REGISTRATION_NOT_FOUND);
    }

    return serializeRegistration(registration);
}

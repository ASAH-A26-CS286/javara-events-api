import crypto from "node:crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { env } from "../config/env";
import { EventStatus, TelegramStatus } from "../constants/enums";
import { AppError, errors } from "../constants/errors";
import { Paginated, PaginationQuery, paginate, toSkipTake } from "../lib/pagination";

export interface CreateRegistrationInput {
    user_name: string;
    user_contact: string;
    telegram_opt_in: boolean;
}

export interface ListRegistrationsQuery extends PaginationQuery {
    search?: string;
    telegram_opt_in?: boolean;
    is_attended?: boolean;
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

interface RegistrationListRecord extends RegistrationRecord {
    attendance: { isAttended: boolean; attendedAt: Date | null } | null;
}

export function toTelegramStatus(reg: {
    telegramOptIn: boolean;
    telegramLink?: { id: string } | null;
}): TelegramStatus {
    if (reg.telegramLink) {
        return TelegramStatus.linked;
    }
    return reg.telegramOptIn ? TelegramStatus.pending : TelegramStatus.none;
}

/**
 * Item daftar pendaftar untuk tabel admin: field `serializeRegistration` ditambah status hadir
 * dan status Telegram. Pendaftar yang belum pernah di-check-in (belum ada baris Attendance)
 * dianggap belum hadir.
 */
export function serializeRegistrationListItem(reg: RegistrationListRecord) {
    return {
        ...serializeRegistration(reg),
        telegram_status: toTelegramStatus(reg),
        is_attended: reg.attendance?.isAttended ?? false,
        attended_at: reg.attendance?.attendedAt?.toISOString() ?? null,
    };
}

export type RegistrationListItem = ReturnType<typeof serializeRegistrationListItem>;

/** Ringkasan seluruh pendaftar event, tidak terpengaruh filter, pencarian, maupun halaman. */
export interface RegistrationSummary {
    total: number;
    attended: number;
    telegram_linked: number;
    telegram_pending: number;
}

export interface RegistrationListResult extends Paginated<RegistrationListItem> {
    summary: RegistrationSummary;
}

export interface RegistrationListRepository {
    findEventExists(eventId: string): Promise<boolean>;
    countRegistrations(where: Prisma.RegistrationWhereInput): Promise<number>;
    findRegistrations(args: {
        where: Prisma.RegistrationWhereInput;
        skip: number;
        take: number;
    }): Promise<RegistrationListRecord[]>;
    countSummary(eventId: string): Promise<RegistrationSummary>;
}

const defaultRegistrationListRepository: RegistrationListRepository = {
    async findEventExists(eventId) {
        const event = await prisma.event.findUnique({
            where: { id: eventId },
            select: { id: true },
        });
        return event !== null;
    },

    countRegistrations(where) {
        return prisma.registration.count({ where });
    },

    findRegistrations({ where, skip, take }) {
        return prisma.registration.findMany({
            where,
            include: {
                ...registrationTelegramLinkInclude,
                // Relasi 1-1 (Attendance.registrationId unik), ikut dalam query yang sama: tanpa N+1.
                attendance: { select: { isAttended: true, attendedAt: true } },
            },
            // `id` sebagai tie-breaker agar urutan antar-halaman stabil saat registeredAt sama.
            orderBy: [{ registeredAt: "desc" }, { id: "asc" }],
            skip,
            take,
        });
    },

    async countSummary(eventId) {
        const [total, attended, telegramLinked, telegramPending] = await Promise.all([
            prisma.registration.count({ where: { eventId } }),
            prisma.registration.count({
                where: { eventId, attendance: { is: { isAttended: true } } },
            }),
            prisma.registration.count({ where: { eventId, telegramLink: { isNot: null } } }),
            prisma.registration.count({
                where: { eventId, telegramOptIn: true, telegramLink: { is: null } },
            }),
        ]);
        return {
            total,
            attended,
            telegram_linked: telegramLinked,
            telegram_pending: telegramPending,
        };
    },
};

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

/**
 * Susun filter daftar pendaftar. Kondisi OR (pencarian & status belum hadir) digabung lewat AND
 * agar tidak saling menimpa.
 */
export function buildRegistrationListWhere(
    eventId: string,
    query: Omit<ListRegistrationsQuery, keyof PaginationQuery>,
): Prisma.RegistrationWhereInput {
    const where: Prisma.RegistrationWhereInput = { eventId };
    const and: Prisma.RegistrationWhereInput[] = [];

    if (typeof query.telegram_opt_in === "boolean") {
        where.telegramOptIn = query.telegram_opt_in;
    }

    if (query.search && query.search.trim().length > 0) {
        const keyword = query.search.trim();
        and.push({
            OR: [
                { userName: { contains: keyword, mode: "insensitive" } },
                { userContact: { contains: keyword, mode: "insensitive" } },
            ],
        });
    }

    if (query.is_attended === true) {
        where.attendance = { is: { isAttended: true } };
    } else if (query.is_attended === false) {
        // Baris Attendance baru dibuat saat check-in pertama, jadi "belum hadir" mencakup
        // pendaftar tanpa baris Attendance maupun yang check-in-nya dibatalkan.
        and.push({
            OR: [{ attendance: { is: null } }, { attendance: { is: { isAttended: false } } }],
        });
    }

    if (and.length > 0) {
        where.AND = and;
    }

    return where;
}

export async function listRegistrationsByEvent(
    eventId: string,
    query: ListRegistrationsQuery,
    repo: RegistrationListRepository = defaultRegistrationListRepository,
): Promise<RegistrationListResult> {
    const exists = await repo.findEventExists(eventId);
    if (!exists) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    const where = buildRegistrationListWhere(eventId, query);

    const [totalItems, registrations, summary] = await Promise.all([
        repo.countRegistrations(where),
        repo.findRegistrations({ where, ...toSkipTake(query) }),
        repo.countSummary(eventId),
    ]);

    return {
        ...paginate(registrations.map(serializeRegistrationListItem), query, totalItems),
        summary,
    };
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

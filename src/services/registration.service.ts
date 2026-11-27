import crypto from "node:crypto";
import { EventStatus, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

export class RegistrationServiceError extends Error {
    statusCode: number;
    code: string;

    constructor(statusCode: number, code: string, message: string) {
        super(message);
        this.name = "RegistrationServiceError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

export interface CreateRegistrationInput {
    user_name: string;
    user_contact: string;
    telegram_opt_in: boolean;
}

export interface ListRegistrationsQuery {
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

function serializeRegistration(reg: {
    id: string;
    eventId: string;
    userName: string;
    userContact: string;
    telegramOptIn: boolean;
    telegramLinkToken: string | null;
    remindedAt: Date | null;
    feedbackRequestedAt: Date | null;
    registeredAt: Date;
}) {
    return {
        id: reg.id,
        event_id: reg.eventId,
        user_name: reg.userName,
        user_contact: reg.userContact,
        telegram_opt_in: reg.telegramOptIn,
        telegram_link_token: reg.telegramLinkToken,
        reminded_at: reg.remindedAt,
        feedback_requested_at: reg.feedbackRequestedAt,
        registered_at: reg.registeredAt,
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
        throw new RegistrationServiceError(
            404,
            "EVENT_NOT_FOUND",
            `Event dengan ID '${eventId}' tidak ditemukan`,
        );
    }

    if (event.status !== EventStatus.published) {
        throw new RegistrationServiceError(
            400,
            "EVENT_NOT_OPEN",
            `Pendaftaran hanya dibuka untuk event berstatus 'published' (status saat ini: '${event.status}')`,
        );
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
        throw new RegistrationServiceError(
            409,
            "DUPLICATE_REGISTRATION",
            "Kontak ini sudah terdaftar pada event tersebut",
        );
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

        return serializeRegistration(created);
    } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
            throw new RegistrationServiceError(
                409,
                "DUPLICATE_REGISTRATION",
                "Kontak ini sudah terdaftar pada event tersebut",
            );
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
        throw new RegistrationServiceError(
            404,
            "EVENT_NOT_FOUND",
            `Event dengan ID '${eventId}' tidak ditemukan`,
        );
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

    const registrations = await prisma.registration.findMany({
        where,
        orderBy: { registeredAt: "desc" },
    });

    return registrations.map(serializeRegistration);
}

export async function getRegistrationById(eventId: string, registrationId: string) {
    const registration = await prisma.registration.findFirst({
        where: {
            id: registrationId,
            eventId,
        },
    });

    if (!registration) {
        throw new RegistrationServiceError(
            404,
            "REGISTRATION_NOT_FOUND",
            `Pendaftaran dengan ID '${registrationId}' tidak ditemukan pada event ini`,
        );
    }

    return serializeRegistration(registration);
}

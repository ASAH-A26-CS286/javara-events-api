import { EventStatus, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";

export class AttendanceServiceError extends Error {
    statusCode: number;
    code: string;

    constructor(statusCode: number, code: string, message: string) {
        super(message);
        this.name = "AttendanceServiceError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

export interface RecordAttendanceInput {
    registration_id: string;
    is_attended: boolean;
    marked_by?: string | null;
}

export interface UpdateAttendanceInput {
    is_attended: boolean;
    marked_by?: string | null;
}

export interface ListAttendancesQuery {
    is_attended?: boolean;
    search?: string;
}

interface AttendanceWithRegistration {
    id: string;
    registrationId: string;
    eventId: string;
    isAttended: boolean;
    attendedAt: Date | null;
    markedBy: string | null;
    registration: {
        userName: string;
        userContact: string;
        registeredAt: Date;
    };
}

function serializeAttendance(item: AttendanceWithRegistration) {
    return {
        id: item.id,
        registration_id: item.registrationId,
        event_id: item.eventId,
        is_attended: item.isAttended,
        attended_at: item.attendedAt,
        marked_by: item.markedBy,
        participant: {
            user_name: item.registration.userName,
            user_contact: item.registration.userContact,
            registered_at: item.registration.registeredAt,
        },
    };
}

function normalizeMarkedBy(raw?: string | null): string | null {
    if (raw === undefined || raw === null) return null;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : null;
}

async function assertActiveEvent(eventId: string) {
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        select: { id: true, status: true },
    });

    if (!event) {
        throw new AttendanceServiceError(
            404,
            "EVENT_NOT_FOUND",
            `Event dengan ID '${eventId}' tidak ditemukan`,
        );
    }

    if (event.status === EventStatus.draft || event.status === EventStatus.cancelled) {
        throw new AttendanceServiceError(
            400,
            "EVENT_NOT_ACTIVE",
            `Kehadiran tidak dapat dicatat untuk event berstatus '${event.status}'`,
        );
    }

    return event;
}

async function assertRegistrationInEvent(eventId: string, registrationId: string) {
    const registration = await prisma.registration.findFirst({
        where: { id: registrationId, eventId },
        select: { id: true },
    });

    if (!registration) {
        throw new AttendanceServiceError(
            404,
            "REGISTRATION_NOT_FOUND",
            `Pendaftaran dengan ID '${registrationId}' tidak ditemukan pada event ini`,
        );
    }

    return registration;
}

export async function recordAttendance(eventId: string, input: RecordAttendanceInput) {
    await assertActiveEvent(eventId);
    await assertRegistrationInEvent(eventId, input.registration_id);

    const attendedAt = input.is_attended ? new Date() : null;
    const markedBy = normalizeMarkedBy(input.marked_by);

    const saved = await prisma.attendance.upsert({
        where: { registrationId: input.registration_id },
        create: {
            registrationId: input.registration_id,
            eventId,
            isAttended: input.is_attended,
            attendedAt,
            markedBy,
        },
        update: {
            isAttended: input.is_attended,
            attendedAt,
            markedBy,
        },
        include: {
            registration: {
                select: {
                    userName: true,
                    userContact: true,
                    registeredAt: true,
                },
            },
        },
    });

    return serializeAttendance(saved);
}

export async function updateAttendanceByRegistration(
    eventId: string,
    registrationId: string,
    input: UpdateAttendanceInput,
) {
    await assertActiveEvent(eventId);
    await assertRegistrationInEvent(eventId, registrationId);

    const attendedAt = input.is_attended ? new Date() : null;
    const markedBy = normalizeMarkedBy(input.marked_by);

    const saved = await prisma.attendance.upsert({
        where: { registrationId },
        create: {
            registrationId,
            eventId,
            isAttended: input.is_attended,
            attendedAt,
            markedBy,
        },
        update: {
            isAttended: input.is_attended,
            attendedAt,
            markedBy,
        },
        include: {
            registration: {
                select: {
                    userName: true,
                    userContact: true,
                    registeredAt: true,
                },
            },
        },
    });

    return serializeAttendance(saved);
}

export async function listAttendancesByEvent(eventId: string, query: ListAttendancesQuery) {
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        select: { id: true },
    });

    if (!event) {
        throw new AttendanceServiceError(
            404,
            "EVENT_NOT_FOUND",
            `Event dengan ID '${eventId}' tidak ditemukan`,
        );
    }

    const where: Prisma.AttendanceWhereInput = { eventId };

    if (typeof query.is_attended === "boolean") {
        where.isAttended = query.is_attended;
    }

    if (query.search && query.search.trim().length > 0) {
        const keyword = query.search.trim();
        where.registration = {
            OR: [
                { userName: { contains: keyword, mode: "insensitive" } },
                { userContact: { contains: keyword, mode: "insensitive" } },
            ],
        };
    }

    const attendances = await prisma.attendance.findMany({
        where,
        orderBy: [{ attendedAt: "desc" }, { id: "asc" }],
        include: {
            registration: {
                select: {
                    userName: true,
                    userContact: true,
                    registeredAt: true,
                },
            },
        },
    });

    return attendances.map(serializeAttendance);
}

export async function getAttendanceByRegistrationId(eventId: string, registrationId: string) {
    await assertRegistrationInEvent(eventId, registrationId);

    const attendance = await prisma.attendance.findFirst({
        where: {
            eventId,
            registrationId,
        },
        include: {
            registration: {
                select: {
                    userName: true,
                    userContact: true,
                    registeredAt: true,
                },
            },
        },
    });

    if (!attendance) {
        throw new AttendanceServiceError(
            404,
            "ATTENDANCE_NOT_FOUND",
            `Data kehadiran untuk pendaftaran '${registrationId}' pada event ini belum tercatat`,
        );
    }

    return serializeAttendance(attendance);
}

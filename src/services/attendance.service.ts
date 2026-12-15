import { Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { EventStatus } from "../constants/enums";
import { AppError, errors } from "../constants/errors";
import { PaginationQuery, paginate, toSkipTake } from "../lib/pagination";

export interface RecordAttendanceInput {
    registration_id: string;
    is_attended: boolean;
    marked_by?: string | null;
}

export interface UpdateAttendanceInput {
    is_attended: boolean;
    marked_by?: string | null;
}

export interface ListAttendancesQuery extends PaginationQuery {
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

const registrationSelect = {
    userName: true,
    userContact: true,
    registeredAt: true,
} as const;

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
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    if (event.status === EventStatus.draft || event.status === EventStatus.cancelled) {
        throw new AppError(errors.EVENT_NOT_ACTIVE);
    }

    return event;
}

async function assertRegistrationInEvent(eventId: string, registrationId: string) {
    const registration = await prisma.registration.findFirst({
        where: { id: registrationId, eventId },
        select: { id: true },
    });

    if (!registration) {
        throw new AppError(errors.REGISTRATION_NOT_FOUND);
    }

    return registration;
}

async function upsertAttendance(
    eventId: string,
    registrationId: string,
    input: UpdateAttendanceInput,
) {
    await assertActiveEvent(eventId);
    await assertRegistrationInEvent(eventId, registrationId);

    const existing = await prisma.attendance.findUnique({
        where: { registrationId },
        select: { attendedAt: true },
    });
    const attendedAt = input.is_attended ? (existing?.attendedAt ?? new Date()) : null;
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
    });

    const registration = await prisma.registration.findUniqueOrThrow({
        where: { id: registrationId },
        select: registrationSelect,
    });

    return serializeAttendance({ ...saved, registration });
}

export async function recordAttendance(eventId: string, input: RecordAttendanceInput) {
    return upsertAttendance(eventId, input.registration_id, {
        is_attended: input.is_attended,
        marked_by: input.marked_by,
    });
}

export async function updateAttendanceByRegistration(
    eventId: string,
    registrationId: string,
    input: UpdateAttendanceInput,
) {
    return upsertAttendance(eventId, registrationId, input);
}

export async function listAttendancesByEvent(eventId: string, query: ListAttendancesQuery) {
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        select: { id: true },
    });

    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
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

    const [totalItems, attendances] = await Promise.all([
        prisma.attendance.count({ where }),
        prisma.attendance.findMany({
            where,
            orderBy: [{ attendedAt: { sort: "desc", nulls: "last" } }, { id: "asc" }],
            include: {
                registration: { select: registrationSelect },
            },
            ...toSkipTake(query),
        }),
    ]);

    return paginate(attendances.map(serializeAttendance), query, totalItems);
}

export async function getAttendanceByRegistrationId(eventId: string, registrationId: string) {
    await assertRegistrationInEvent(eventId, registrationId);

    const attendance = await prisma.attendance.findFirst({
        where: {
            eventId,
            registrationId,
        },
        include: {
            registration: { select: registrationSelect },
        },
    });

    if (!attendance) {
        throw new AppError(errors.ATTENDANCE_NOT_FOUND);
    }

    return serializeAttendance(attendance);
}

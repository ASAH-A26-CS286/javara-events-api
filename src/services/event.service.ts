import { Event, Prisma } from "@prisma/client";
import { prisma } from "../lib/prisma";
import { EventStatus, LocationType } from "../constants/enums";
import { AppError, errors } from "../constants/errors";
import { PaginationQuery, paginate, toSkipTake } from "../lib/pagination";

export interface ListEventsFilter extends PaginationQuery {
    status?: EventStatus;
    location_type?: LocationType;
    theme?: string;
}

export interface CreateEventInput {
    title: string;
    theme: string;
    description?: string | null;
    scheduled_at: string;
    location_type: LocationType;
    location_name: string;
    collaborator?: string | null;
    target_participants: number;
    status?: EventStatus;
}

export interface UpdateEventInput {
    title?: string;
    theme?: string;
    description?: string | null;
    scheduled_at?: string;
    location_type?: LocationType;
    location_name?: string;
    collaborator?: string | null;
    target_participants?: number;
    status?: EventStatus;
}

export type EventWithRegistrationCount = Event & {
    _count?: {
        registrations: number;
    };
};

const eventRegistrationCountInclude = {
    _count: {
        select: { registrations: true },
    },
} as const;

export function serializeEvent(event: EventWithRegistrationCount) {
    return {
        id: event.id,
        title: event.title,
        theme: event.theme,
        description: event.description,
        scheduled_at: event.scheduledAt.toISOString(),
        location_type: event.locationType,
        location_name: event.locationName,
        collaborator: event.collaborator,
        target_participants: event.targetParticipants,
        registrations_count: event._count?.registrations ?? 0,
        status: event.status,
        is_synthetic: event.isSynthetic,
        created_at: event.createdAt.toISOString(),
        updated_at: event.updatedAt.toISOString(),
    };
}

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Batas antara event "mendatang" dan "lampau": awal hari ini (00:00 WIB) dalam UTC.
 * Event yang berlangsung hari ini tetap dianggap mendatang sampai hari berganti,
 * karena event tidak punya waktu selesai.
 */
export function startOfTodayWibUtc(now: Date = new Date()): Date {
    const wibMs = now.getTime() + WIB_OFFSET_MS;
    return new Date(wibMs - (((wibMs % DAY_MS) + DAY_MS) % DAY_MS) - WIB_OFFSET_MS);
}

export interface SegmentSlice {
    skip: number;
    take: number;
}

/**
 * Petakan satu jendela offset (`skip`/`take`) ke dua segmen berurutan: segmen pertama
 * berisi `firstCount` baris, segmen kedua menyambung setelahnya. `take` 0 berarti segmen
 * tersebut tidak perlu di-query.
 */
export function splitPageAcrossSegments(
    skip: number,
    take: number,
    firstCount: number,
): { first: SegmentSlice; second: SegmentSlice } {
    const firstTake = Math.max(0, Math.min(take, firstCount - skip));
    const secondSkip = Math.max(0, skip - firstCount);
    return {
        first: { skip: Math.min(skip, firstCount), take: firstTake },
        second: { skip: secondSkip, take: take - firstTake },
    };
}

export interface EventListRepository {
    countEvents(where: Prisma.EventWhereInput): Promise<number>;
    findEvents(args: {
        where: Prisma.EventWhereInput;
        orderBy: Prisma.EventOrderByWithRelationInput[];
        skip: number;
        take: number;
    }): Promise<EventWithRegistrationCount[]>;
}

const defaultEventListRepository: EventListRepository = {
    countEvents(where) {
        return prisma.event.count({ where });
    },
    findEvents({ where, orderBy, skip, take }) {
        return prisma.event.findMany({
            where,
            include: eventRegistrationCountInclude,
            orderBy,
            skip,
            take,
        });
    },
};

export function buildEventListWhere(filter: ListEventsFilter): Prisma.EventWhereInput {
    const where: Prisma.EventWhereInput = {};

    if (filter.status) {
        where.status = filter.status;
    }
    if (filter.location_type) {
        where.locationType = filter.location_type;
    }
    if (filter.theme) {
        where.theme = {
            contains: filter.theme,
            mode: "insensitive",
        };
    }

    return where;
}

/**
 * Urutan daftar event: event mendatang (termasuk hari ini) lebih dulu, dari yang paling
 * dekat; event lampau menyusul di halaman akhir, dari yang paling baru lewat.
 */
export async function listEvents(
    filter: ListEventsFilter,
    repo: EventListRepository = defaultEventListRepository,
    now: Date = new Date(),
) {
    const where = buildEventListWhere(filter);
    const cutoff = startOfTodayWibUtc(now);
    const upcomingWhere: Prisma.EventWhereInput = {
        AND: [where, { scheduledAt: { gte: cutoff } }],
    };
    const pastWhere: Prisma.EventWhereInput = { AND: [where, { scheduledAt: { lt: cutoff } }] };

    const [upcomingCount, pastCount] = await Promise.all([
        repo.countEvents(upcomingWhere),
        repo.countEvents(pastWhere),
    ]);

    const { skip, take } = toSkipTake(filter);
    const { first, second } = splitPageAcrossSegments(skip, take, upcomingCount);

    // `id` sebagai tie-breaker agar urutan antar-halaman stabil saat scheduledAt sama.
    const [upcoming, past] = await Promise.all([
        first.take > 0
            ? repo.findEvents({
                  where: upcomingWhere,
                  orderBy: [{ scheduledAt: "asc" }, { id: "asc" }],
                  ...first,
              })
            : Promise.resolve([]),
        second.take > 0 && second.skip < pastCount
            ? repo.findEvents({
                  where: pastWhere,
                  orderBy: [{ scheduledAt: "desc" }, { id: "asc" }],
                  ...second,
              })
            : Promise.resolve([]),
    ]);

    return paginate([...upcoming, ...past].map(serializeEvent), filter, upcomingCount + pastCount);
}

export async function getEventById(eventId: string) {
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        include: eventRegistrationCountInclude,
    });

    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    return serializeEvent(event);
}

export async function createEvent(input: CreateEventInput) {
    const event = await prisma.event.create({
        data: {
            title: input.title,
            theme: input.theme,
            description:
                input.description === undefined || input.description === ""
                    ? null
                    : input.description,
            scheduledAt: new Date(input.scheduled_at),
            locationType: input.location_type,
            locationName: input.location_name,
            collaborator:
                input.collaborator === undefined || input.collaborator === ""
                    ? null
                    : input.collaborator,
            targetParticipants: input.target_participants,
            status: input.status ?? EventStatus.draft,
            isSynthetic: false,
        },
    });

    return serializeEvent(event);
}

export async function updateEvent(eventId: string, input: UpdateEventInput) {
    const existing = await prisma.event.findUnique({
        where: { id: eventId },
        select: { id: true },
    });

    if (!existing) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    const data: Prisma.EventUpdateInput = {};

    if (input.title !== undefined) data.title = input.title;
    if (input.theme !== undefined) data.theme = input.theme;
    if (input.description !== undefined) {
        data.description = input.description === "" ? null : input.description;
    }
    if (input.scheduled_at !== undefined) {
        data.scheduledAt = new Date(input.scheduled_at);
    }
    if (input.location_type !== undefined) data.locationType = input.location_type;
    if (input.location_name !== undefined) data.locationName = input.location_name;
    if (input.collaborator !== undefined) {
        data.collaborator = input.collaborator === "" ? null : input.collaborator;
    }
    if (input.target_participants !== undefined) {
        data.targetParticipants = input.target_participants;
    }
    if (input.status !== undefined) data.status = input.status;

    const updated = await prisma.event.update({
        where: { id: eventId },
        data,
        include: eventRegistrationCountInclude,
    });

    return serializeEvent(updated);
}

export async function deleteEvent(eventId: string) {
    const event = await prisma.event.findUnique({
        where: { id: eventId },
        include: eventRegistrationCountInclude,
    });

    if (!event) {
        throw new AppError(errors.EVENT_NOT_FOUND);
    }

    if (event._count.registrations > 0) {
        throw new AppError(errors.EVENT_HAS_REGISTRATIONS);
    }

    await prisma.event.delete({
        where: { id: eventId },
    });

    return { id: event.id };
}

import { Prisma } from "@prisma/client";
import { EventStatus, LocationType, Sentiment, SentimentFilter } from "../constants/enums";
import { AppError, errors } from "../constants/errors";
import {
    DEFAULT_PAGE,
    DEFAULT_PAGE_LIMIT,
    PaginationMeta,
    PaginationQuery,
    buildPaginationMeta,
    toSkipTake,
} from "../lib/pagination";
import { prisma } from "../lib/prisma";
import {
    DashboardLocationFilter,
    DashboardSummaryQuery,
    ListFeedbacksQuery,
} from "../validators/dashboard.validator";

export const ACTIVE_DASHBOARD_EVENT_STATUSES: readonly EventStatus[] = [
    EventStatus.published,
    EventStatus.ongoing,
    EventStatus.completed,
];

export const DATA_LABEL_SYNTHETIC = "Data synthetic";
export const DATA_LABEL_ACTUAL = "Data aktual";
export const FEEDBACK_CLASSIFICATION_LABEL = "Hasil klasifikasi model AI";
export const COLLABORATOR_NONE_FILTER = "none";

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;

export interface DashboardEventRow {
    id: string;
    title: string;
    theme: string;
    locationType: LocationType;
    collaborator: string | null;
    status: EventStatus;
    scheduledAt: Date;
    targetParticipants: number;
    isSynthetic: boolean;
    _count: {
        registrations: number;
    };
}

export interface EventAttendanceCountRow {
    eventId: string;
    count: number;
}

export interface EventFeedbackSentimentCountRow {
    eventId: string;
    sentiment: Sentiment | null;
    count: number;
}

export interface FeedbackSentimentCountRow {
    sentiment: Sentiment | null;
    count: number;
}

export interface FeedbackItemRow {
    id: string;
    eventId: string;
    feedbackText: string;
    sentiment: Sentiment | null;
    confidence: number | null;
    submittedAt: Date;
    event: {
        title: string;
    };
}

export interface DashboardRepository {
    findActiveEvents(where: Prisma.EventWhereInput): Promise<DashboardEventRow[]>;
    countAttendedByEventIds(eventIds: string[]): Promise<EventAttendanceCountRow[]>;
    countFeedbackSentimentsByEventIds(
        eventIds: string[],
    ): Promise<EventFeedbackSentimentCountRow[]>;
    findEventExists(eventId: string): Promise<boolean>;
    countFeedbackSentiments(where: Prisma.FeedbackWhereInput): Promise<FeedbackSentimentCountRow[]>;
    countFeedbackItems(where: Prisma.FeedbackWhereInput): Promise<number>;
    findFeedbackItems(args: {
        where: Prisma.FeedbackWhereInput;
        skip: number;
        take: number;
    }): Promise<FeedbackItemRow[]>;
}

const defaultDashboardRepository: DashboardRepository = {
    async findActiveEvents(where) {
        return prisma.event.findMany({
            where,
            select: {
                id: true,
                title: true,
                theme: true,
                locationType: true,
                collaborator: true,
                status: true,
                scheduledAt: true,
                targetParticipants: true,
                isSynthetic: true,
                _count: {
                    select: {
                        registrations: true,
                    },
                },
            },
            orderBy: [{ scheduledAt: "desc" }, { id: "asc" }],
        });
    },

    async countAttendedByEventIds(eventIds) {
        if (eventIds.length === 0) {
            return [];
        }

        const rows = await prisma.attendance.groupBy({
            by: ["eventId"],
            where: {
                eventId: { in: eventIds },
                isAttended: true,
            },
            _count: {
                _all: true,
            },
        });

        return rows.map((row) => ({
            eventId: row.eventId,
            count: row._count._all,
        }));
    },

    async countFeedbackSentimentsByEventIds(eventIds) {
        if (eventIds.length === 0) {
            return [];
        }

        const rows = await prisma.feedback.groupBy({
            by: ["eventId", "sentiment"],
            where: {
                eventId: { in: eventIds },
            },
            _count: {
                _all: true,
            },
        });

        return rows.map((row) => ({
            eventId: row.eventId,
            sentiment: row.sentiment,
            count: row._count._all,
        }));
    },

    async findEventExists(eventId) {
        const event = await prisma.event.findUnique({
            where: { id: eventId },
            select: { id: true },
        });
        return event !== null;
    },

    async countFeedbackSentiments(where) {
        const rows = await prisma.feedback.groupBy({
            by: ["sentiment"],
            where,
            _count: {
                _all: true,
            },
        });

        return rows.map((row) => ({
            sentiment: row.sentiment,
            count: row._count._all,
        }));
    },

    async countFeedbackItems(where) {
        return prisma.feedback.count({ where });
    },

    async findFeedbackItems({ where, skip, take }) {
        return prisma.feedback.findMany({
            where,
            select: {
                id: true,
                eventId: true,
                feedbackText: true,
                sentiment: true,
                confidence: true,
                submittedAt: true,
                event: {
                    select: {
                        title: true,
                    },
                },
            },
            orderBy: [{ submittedAt: "desc" }, { id: "asc" }],
            skip,
            take,
        });
    },
};

export function round4(value: number): number {
    return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

export function safeRatio(numerator: number, denominator: number): number | null {
    if (denominator <= 0) {
        return null;
    }
    return round4(numerator / denominator);
}

export function computeNoShowRate(attendanceRate: number | null): number | null {
    if (attendanceRate === null) {
        return null;
    }
    return round4(1 - attendanceRate);
}

export function computePositiveFeedbackRate(
    positiveFeedbacks: number,
    totalFeedbacks: number,
    unclassifiedFeedbacks: number,
): number | null {
    const classifiedFeedbacks = totalFeedbacks - unclassifiedFeedbacks;
    return safeRatio(positiveFeedbacks, classifiedFeedbacks);
}

/** Konversi YYYY-MM-DD ke awal hari WIB (00:00:00+07:00) dalam UTC. */
export function parseWibDateStartUtc(dateStr: string): Date {
    const [yearStr, monthStr, dayStr] = dateStr.split("-");
    const utcMidnightMs = Date.UTC(Number(yearStr), Number(monthStr) - 1, Number(dayStr));
    return new Date(utcMidnightMs - WIB_OFFSET_MS);
}

/** Konversi YYYY-MM-DD ke awal hari berikutnya WIB (batas eksklusif `<`) dalam UTC. */
export function parseWibDateEndExclusiveUtc(dateStr: string): Date {
    const [yearStr, monthStr, dayStr] = dateStr.split("-");
    const nextDayUtcMidnightMs = Date.UTC(
        Number(yearStr),
        Number(monthStr) - 1,
        Number(dayStr) + 1,
    );
    return new Date(nextDayUtcMidnightMs - WIB_OFFSET_MS);
}

/** Kelompokkan timestamp ke bulan YYYY-MM dalam zona waktu WIB (UTC+7). */
export function toWibMonth(date: Date): string {
    const wib = new Date(date.getTime() + WIB_OFFSET_MS);
    const year = wib.getUTCFullYear();
    const month = String(wib.getUTCMonth() + 1).padStart(2, "0");
    return `${year}-${month}`;
}

export function hasFinalAttendance(status: EventStatus): boolean {
    return status === EventStatus.completed;
}

interface MetricAccumulator {
    totalEvents: number;
    totalTarget: number;
    totalRegistrations: number;
    totalAttendances: number;
    totalFeedbacks: number;
    positiveFeedbacks: number;
    unclassifiedFeedbacks: number;
    completedTarget: number;
    completedRegistrations: number;
    completedAttendances: number;
}

function createAccumulator(): MetricAccumulator {
    return {
        totalEvents: 0,
        totalTarget: 0,
        totalRegistrations: 0,
        totalAttendances: 0,
        totalFeedbacks: 0,
        positiveFeedbacks: 0,
        unclassifiedFeedbacks: 0,
        completedTarget: 0,
        completedRegistrations: 0,
        completedAttendances: 0,
    };
}

function addEventMetrics(
    acc: MetricAccumulator,
    metrics: {
        status: EventStatus;
        targetParticipants: number;
        totalRegistrations: number;
        totalAttendances: number;
        totalFeedbacks: number;
        positiveFeedbacks: number;
        unclassifiedFeedbacks: number;
    },
): void {
    acc.totalEvents += 1;
    acc.totalTarget += metrics.targetParticipants;
    acc.totalRegistrations += metrics.totalRegistrations;
    acc.totalAttendances += metrics.totalAttendances;
    acc.totalFeedbacks += metrics.totalFeedbacks;
    acc.positiveFeedbacks += metrics.positiveFeedbacks;
    acc.unclassifiedFeedbacks += metrics.unclassifiedFeedbacks;

    if (hasFinalAttendance(metrics.status)) {
        acc.completedTarget += metrics.targetParticipants;
        acc.completedRegistrations += metrics.totalRegistrations;
        acc.completedAttendances += metrics.totalAttendances;
    }
}

function accumulatedAttendanceRate(acc: MetricAccumulator): number | null {
    return safeRatio(acc.completedAttendances, acc.completedRegistrations);
}

function accumulatedAchievementRate(acc: MetricAccumulator): number | null {
    return safeRatio(acc.completedAttendances, acc.completedTarget);
}

interface EventFeedbackCounts {
    total: number;
    positive: number;
    negative: number;
    unclassified: number;
}

export interface DashboardSummaryResult {
    is_synthetic_data: boolean;
    data_label: string;
    filters_applied: {
        location_type: DashboardLocationFilter;
        start_date: string | null;
        end_date: string | null;
        theme: string | null;
        collaborator: string | null;
    };
    kpi: {
        total_events: number;
        total_target: number;
        total_registrations: number;
        total_attendances: number;
        fill_rate: number | null;
        attendance_rate: number | null;
        achievement_rate: number | null;
        no_show_rate: number | null;
        total_feedbacks: number;
        unclassified_feedbacks: number;
        positive_feedback_rate: number | null;
    };
    location_comparison: Array<{
        location_type: LocationType;
        total_events: number;
        fill_rate: number | null;
        attendance_rate: number | null;
        achievement_rate: number | null;
        positive_feedback_rate: number | null;
    }>;
    trends: Array<{
        period: string;
        total_events: number;
        total_target: number;
        total_registrations: number;
        total_attendances: number;
        fill_rate: number | null;
        attendance_rate: number | null;
        achievement_rate: number | null;
        positive_feedback_rate: number | null;
    }>;
    events: Array<{
        id: string;
        title: string;
        theme: string;
        location_type: LocationType;
        collaborator: string | null;
        status: EventStatus;
        scheduled_at: string;
        target_participants: number;
        total_registrations: number;
        total_attendances: number;
        fill_rate: number | null;
        attendance_rate: number | null;
        achievement_rate: number | null;
        total_feedbacks: number;
        positive_feedbacks: number;
        negative_feedbacks: number;
        unclassified_feedbacks: number;
        positive_feedback_rate: number | null;
    }>;
}

export function buildDashboardEventWhere(query: DashboardSummaryQuery): {
    where: Prisma.EventWhereInput;
    normalizedCollaborator: string | null;
} {
    const where: Prisma.EventWhereInput = {
        status: {
            in: [...ACTIVE_DASHBOARD_EVENT_STATUSES],
        },
    };

    if (query.location_type && query.location_type !== "all") {
        where.locationType = query.location_type;
    }

    if (query.start_date || query.end_date) {
        const scheduledAt: Prisma.DateTimeFilter = {};
        if (query.start_date) {
            scheduledAt.gte = parseWibDateStartUtc(query.start_date);
        }
        if (query.end_date) {
            scheduledAt.lt = parseWibDateEndExclusiveUtc(query.end_date);
        }
        where.scheduledAt = scheduledAt;
    }

    if (query.theme) {
        // Tema adalah nilai enum (shop, workshop_tasting, ...), jadi harus cocok persis:
        // `contains` akan membuat theme=shop ikut menangkap workshop_tasting.
        // Case-insensitive karena data tersimpan uppercase (SHOP) sementara FE mengirim lowercase.
        where.theme = {
            equals: query.theme,
            mode: "insensitive",
        };
    }

    let normalizedCollaborator: string | null = null;
    if (query.collaborator) {
        if (query.collaborator.toLowerCase() === COLLABORATOR_NONE_FILTER) {
            normalizedCollaborator = COLLABORATOR_NONE_FILTER;
            where.OR = [{ collaborator: null }, { collaborator: "" }];
        } else {
            normalizedCollaborator = query.collaborator;
            where.collaborator = {
                equals: query.collaborator,
                mode: "insensitive",
            };
        }
    }

    return { where, normalizedCollaborator };
}

export async function getDashboardSummary(
    query: DashboardSummaryQuery,
    repo: DashboardRepository = defaultDashboardRepository,
): Promise<DashboardSummaryResult> {
    const locationFilter: DashboardLocationFilter = query.location_type ?? "all";
    const { where, normalizedCollaborator } = buildDashboardEventWhere({
        ...query,
        location_type: locationFilter,
    });

    const activeEvents = await repo.findActiveEvents(where);
    const eventIds = activeEvents.map((event) => event.id);

    const [attendanceRows, feedbackRows] =
        eventIds.length > 0
            ? await Promise.all([
                  repo.countAttendedByEventIds(eventIds),
                  repo.countFeedbackSentimentsByEventIds(eventIds),
              ])
            : [[], []];

    const attendanceByEvent = new Map<string, number>();
    for (const row of attendanceRows) {
        attendanceByEvent.set(row.eventId, row.count);
    }

    const feedbackByEvent = new Map<string, EventFeedbackCounts>();
    for (const row of feedbackRows) {
        const entry = feedbackByEvent.get(row.eventId) ?? {
            total: 0,
            positive: 0,
            negative: 0,
            unclassified: 0,
        };
        entry.total += row.count;
        if (row.sentiment === Sentiment.positive) {
            entry.positive += row.count;
        } else if (row.sentiment === Sentiment.negative) {
            entry.negative += row.count;
        } else {
            entry.unclassified += row.count;
        }
        feedbackByEvent.set(row.eventId, entry);
    }

    const overall = createAccumulator();
    const locationTypesToReport: LocationType[] =
        locationFilter === "all"
            ? [LocationType.javara_store_kemang, LocationType.partner_location]
            : [locationFilter];
    const byLocation = new Map<LocationType, MetricAccumulator>(
        locationTypesToReport.map((loc) => [loc, createAccumulator()]),
    );
    const byMonth = new Map<string, MetricAccumulator>();

    let hasSyntheticData = false;

    const serializedEvents = activeEvents.map((event) => {
        if (event.isSynthetic) {
            hasSyntheticData = true;
        }

        const attendanceFinal = hasFinalAttendance(event.status);
        const totalRegistrations = event._count.registrations;
        const totalAttendances = attendanceByEvent.get(event.id) ?? 0;
        const fbCounts = feedbackByEvent.get(event.id) ?? {
            total: 0,
            positive: 0,
            negative: 0,
            unclassified: 0,
        };

        const eventMetrics = {
            status: event.status,
            targetParticipants: event.targetParticipants,
            totalRegistrations,
            totalAttendances,
            totalFeedbacks: fbCounts.total,
            positiveFeedbacks: fbCounts.positive,
            unclassifiedFeedbacks: fbCounts.unclassified,
        };

        addEventMetrics(overall, eventMetrics);

        const locAcc = byLocation.get(event.locationType);
        if (locAcc) {
            addEventMetrics(locAcc, eventMetrics);
        }

        const period = toWibMonth(event.scheduledAt);
        let monthAcc = byMonth.get(period);
        if (!monthAcc) {
            monthAcc = createAccumulator();
            byMonth.set(period, monthAcc);
        }
        addEventMetrics(monthAcc, eventMetrics);

        return {
            id: event.id,
            title: event.title,
            theme: event.theme,
            location_type: event.locationType,
            collaborator: event.collaborator,
            status: event.status,
            scheduled_at: event.scheduledAt.toISOString(),
            target_participants: event.targetParticipants,
            total_registrations: totalRegistrations,
            total_attendances: totalAttendances,
            fill_rate: safeRatio(totalRegistrations, event.targetParticipants),
            attendance_rate: attendanceFinal
                ? safeRatio(totalAttendances, totalRegistrations)
                : null,
            achievement_rate: attendanceFinal
                ? safeRatio(totalAttendances, event.targetParticipants)
                : null,
            total_feedbacks: fbCounts.total,
            positive_feedbacks: fbCounts.positive,
            negative_feedbacks: fbCounts.negative,
            unclassified_feedbacks: fbCounts.unclassified,
            positive_feedback_rate: computePositiveFeedbackRate(
                fbCounts.positive,
                fbCounts.total,
                fbCounts.unclassified,
            ),
        };
    });

    const overallAttendanceRate = accumulatedAttendanceRate(overall);

    const locationComparison = locationTypesToReport.map((locationType) => {
        const acc = byLocation.get(locationType) ?? createAccumulator();
        return {
            location_type: locationType,
            total_events: acc.totalEvents,
            fill_rate: safeRatio(acc.totalRegistrations, acc.totalTarget),
            attendance_rate: accumulatedAttendanceRate(acc),
            achievement_rate: accumulatedAchievementRate(acc),
            positive_feedback_rate: computePositiveFeedbackRate(
                acc.positiveFeedbacks,
                acc.totalFeedbacks,
                acc.unclassifiedFeedbacks,
            ),
        };
    });

    const trends = Array.from(byMonth.entries())
        .sort(([periodA], [periodB]) => periodA.localeCompare(periodB))
        .map(([period, acc]) => ({
            period,
            total_events: acc.totalEvents,
            total_target: acc.totalTarget,
            total_registrations: acc.totalRegistrations,
            total_attendances: acc.totalAttendances,
            fill_rate: safeRatio(acc.totalRegistrations, acc.totalTarget),
            attendance_rate: accumulatedAttendanceRate(acc),
            achievement_rate: accumulatedAchievementRate(acc),
            positive_feedback_rate: computePositiveFeedbackRate(
                acc.positiveFeedbacks,
                acc.totalFeedbacks,
                acc.unclassifiedFeedbacks,
            ),
        }));

    return {
        is_synthetic_data: hasSyntheticData,
        data_label: hasSyntheticData ? DATA_LABEL_SYNTHETIC : DATA_LABEL_ACTUAL,
        filters_applied: {
            location_type: locationFilter,
            start_date: query.start_date ?? null,
            end_date: query.end_date ?? null,
            theme: query.theme ?? null,
            collaborator: normalizedCollaborator,
        },
        kpi: {
            total_events: overall.totalEvents,
            total_target: overall.totalTarget,
            total_registrations: overall.totalRegistrations,
            total_attendances: overall.totalAttendances,
            fill_rate: safeRatio(overall.totalRegistrations, overall.totalTarget),
            attendance_rate: overallAttendanceRate,
            achievement_rate: accumulatedAchievementRate(overall),
            no_show_rate: computeNoShowRate(overallAttendanceRate),
            total_feedbacks: overall.totalFeedbacks,
            unclassified_feedbacks: overall.unclassifiedFeedbacks,
            positive_feedback_rate: computePositiveFeedbackRate(
                overall.positiveFeedbacks,
                overall.totalFeedbacks,
                overall.unclassifiedFeedbacks,
            ),
        },
        location_comparison: locationComparison,
        trends,
        events: serializedEvents,
    };
}

export interface FeedbackListResult {
    classification_label: string;
    summary: {
        total: number;
        positive: number;
        negative: number;
        unclassified: number;
        positive_feedback_rate: number | null;
    };
    items: Array<{
        id: string;
        event_id: string;
        event_title: string;
        text: string;
        sentiment: Sentiment | null;
        confidence: number | null;
        created_at: string;
    }>;
    pagination: PaginationMeta;
}

export async function listFeedbacks(
    query: ListFeedbacksQuery,
    options: { requireEventExists?: boolean } = {},
    repo: DashboardRepository = defaultDashboardRepository,
): Promise<FeedbackListResult> {
    if (options.requireEventExists && query.event_id) {
        const exists = await repo.findEventExists(query.event_id);
        if (!exists) {
            throw new AppError(errors.EVENT_NOT_FOUND);
        }
    }

    const summaryWhere: Prisma.FeedbackWhereInput = {};
    if (query.event_id) {
        summaryWhere.eventId = query.event_id;
    }

    const hasDashboardEventFilter =
        query.location_type !== undefined ||
        query.start_date !== undefined ||
        query.end_date !== undefined ||
        query.theme !== undefined ||
        query.collaborator !== undefined;

    if (hasDashboardEventFilter) {
        const { where: eventWhere } = buildDashboardEventWhere({
            location_type: query.location_type ?? "all",
            start_date: query.start_date,
            end_date: query.end_date,
            theme: query.theme,
            collaborator: query.collaborator,
        });
        summaryWhere.event = eventWhere;
    }

    const itemWhere: Prisma.FeedbackWhereInput = { ...summaryWhere };
    if (query.sentiment === SentimentFilter.unclassified) {
        itemWhere.sentiment = null;
    } else if (query.sentiment === SentimentFilter.positive) {
        itemWhere.sentiment = Sentiment.positive;
    } else if (query.sentiment === SentimentFilter.negative) {
        itemWhere.sentiment = Sentiment.negative;
    }

    const pageQuery: PaginationQuery = {
        page: query.page ?? DEFAULT_PAGE,
        limit: query.limit ?? DEFAULT_PAGE_LIMIT,
    };

    const [sentimentRows, totalItems, items] = await Promise.all([
        repo.countFeedbackSentiments(summaryWhere),
        repo.countFeedbackItems(itemWhere),
        repo.findFeedbackItems({ where: itemWhere, ...toSkipTake(pageQuery) }),
    ]);

    let positive = 0;
    let negative = 0;
    let unclassified = 0;

    for (const row of sentimentRows) {
        if (row.sentiment === Sentiment.positive) {
            positive += row.count;
        } else if (row.sentiment === Sentiment.negative) {
            negative += row.count;
        } else {
            unclassified += row.count;
        }
    }

    const total = positive + negative + unclassified;

    return {
        classification_label: FEEDBACK_CLASSIFICATION_LABEL,
        summary: {
            total,
            positive,
            negative,
            unclassified,
            positive_feedback_rate: computePositiveFeedbackRate(positive, total, unclassified),
        },
        items: items.map((item) => ({
            id: item.id,
            event_id: item.eventId,
            event_title: item.event.title,
            text: item.feedbackText,
            sentiment: item.sentiment,
            confidence: item.confidence,
            created_at: item.submittedAt.toISOString(),
        })),
        pagination: buildPaginationMeta(pageQuery, totalItems),
    };
}

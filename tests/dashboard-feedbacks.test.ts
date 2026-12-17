import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { EventStatus, LocationType, Sentiment, SentimentFilter } from "../src/constants/enums";
import { AppError, ErrorCode, errors } from "../src/constants/errors";
import { validate } from "../src/lib/validate";
import {
    ACTIVE_DASHBOARD_EVENT_STATUSES,
    DATA_LABEL_ACTUAL,
    DATA_LABEL_SYNTHETIC,
    DashboardEventRow,
    DashboardRepository,
    EventAttendanceCountRow,
    EventFeedbackSentimentCountRow,
    FEEDBACK_CLASSIFICATION_LABEL,
    FeedbackItemRow,
    FeedbackSentimentCountRow,
    buildDashboardEventWhere,
    computeNoShowRate,
    computePositiveFeedbackRate,
    getDashboardSummary,
    listFeedbacks,
    parseWibDateEndExclusiveUtc,
    parseWibDateStartUtc,
    round4,
    safeRatio,
    toWibMonth,
} from "../src/services/dashboard.service";
import {
    dashboardSummaryQuerySchema,
    listEventFeedbacksQuerySchema,
    listFeedbacksQuerySchema,
} from "../src/validators/dashboard.validator";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-dashboard-feedbacks";

interface ApiErrorPayload {
    success: boolean;
    error?: {
        code?: string;
        message?: string;
        details?: Array<{ field: string; reason: string }>;
    };
}

function createMockRepository(overrides: Partial<DashboardRepository> = {}): DashboardRepository {
    return {
        async findActiveEvents() {
            return [];
        },
        async countAttendedByEventIds() {
            return [];
        },
        async countFeedbackSentimentsByEventIds() {
            return [];
        },
        async findEventExists() {
            return true;
        },
        async countFeedbackSentiments() {
            return [];
        },
        async countFeedbackItems() {
            return 0;
        },
        async findFeedbackItems() {
            return [];
        },
        ...overrides,
    };
}

void describe("dashboard metric and WIB date helpers", () => {
    void it("rounds ratios to 4 decimal places and handles zero denominators safely", () => {
        assert.equal(round4(0.72244), 0.7224);
        assert.equal(round4(0.72245), 0.7225);
        assert.equal(safeRatio(28, 30), 0.9333);
        assert.equal(safeRatio(25, 28), 0.8929);
        assert.equal(safeRatio(10, 0), null);
        assert.equal(computeNoShowRate(0.8929), 0.1071);
        assert.equal(computeNoShowRate(null), null);
        assert.equal(computePositiveFeedbackRate(17, 22, 2), 0.85);
        assert.equal(computePositiveFeedbackRate(0, 5, 5), null);
    });

    void it("converts WIB calendar dates and timestamps across UTC month boundaries", () => {
        assert.equal(parseWibDateStartUtc("2026-10-01").toISOString(), "2026-09-30T17:00:00.000Z");
        assert.equal(
            parseWibDateEndExclusiveUtc("2026-10-31").toISOString(),
            "2026-10-31T17:00:00.000Z",
        );

        // 2026-10-31T17:30:00Z == 2026-11-01T00:30:00+07:00 (WIB November)
        assert.equal(toWibMonth(new Date("2026-10-31T17:30:00.000Z")), "2026-11");
        // 2026-10-31T16:59:59Z == 2026-10-31T23:59:59+07:00 (WIB October)
        assert.equal(toWibMonth(new Date("2026-10-31T16:59:59.000Z")), "2026-10");
    });
});

void describe("dashboard & feedback query validators", () => {
    void it("applies defaults and accepts valid filters including collaborator=none", () => {
        const dash = validate(dashboardSummaryQuerySchema, {
            start_date: "2026-01-01",
            end_date: "2026-12-31",
            theme: "workshop_tasting",
            collaborator: "none",
        });
        assert.equal(dash.location_type, "all");
        assert.equal(dash.collaborator, "none");

        const fb = validate(listFeedbacksQuerySchema, {
            sentiment: "unclassified",
            limit: "50",
            page: "2",
        });
        assert.equal(fb.sentiment, SentimentFilter.unclassified);
        assert.equal(fb.limit, 50);
        assert.equal(fb.page, 2);
        assert.equal(fb.location_type, undefined);
        assert.equal(fb.start_date, undefined);
        assert.equal(fb.end_date, undefined);
        assert.equal(fb.theme, undefined);
        assert.equal(fb.collaborator, undefined);

        const fbFiltered = validate(listFeedbacksQuerySchema, {
            sentiment: "negative",
            location_type: "javara_store_kemang",
            start_date: "2026-10-01",
            end_date: "2026-12-31",
            theme: "workshop_tasting",
            collaborator: "none",
            limit: "5",
            page: "1",
        });
        assert.equal(fbFiltered.location_type, LocationType.javara_store_kemang);
        assert.equal(fbFiltered.start_date, "2026-10-01");
        assert.equal(fbFiltered.end_date, "2026-12-31");
        assert.equal(fbFiltered.theme, "workshop_tasting");
        assert.equal(fbFiltered.collaborator, "none");

        const evFb = validate(listEventFeedbacksQuerySchema, {});
        assert.equal(evFb.limit, 20);
        assert.equal(evFb.page, 1);
    });

    void it("rejects invalid calendar dates, reversed date ranges, and out-of-range pagination", () => {
        assert.throws(() => validate(dashboardSummaryQuerySchema, { start_date: "2026-02-30" }), {
            name: "AppError",
        });

        let rangeError: unknown;
        try {
            validate(dashboardSummaryQuerySchema, {
                start_date: "2026-12-31",
                end_date: "2026-01-01",
            });
        } catch (err) {
            rangeError = err;
        }
        assert.ok(rangeError instanceof AppError);
        assert.equal(rangeError.statusCode, 422);
        assert.equal(rangeError.details?.[0]?.field, "end_date");

        assert.throws(() => validate(dashboardSummaryQuerySchema, { location_type: "unknown" }), {
            name: "AppError",
        });
        assert.throws(() => validate(listFeedbacksQuerySchema, { sentiment: "neutral" }), {
            name: "AppError",
        });
        assert.throws(() => validate(listFeedbacksQuerySchema, { limit: "101" }), {
            name: "AppError",
        });
        assert.throws(() => validate(listFeedbacksQuerySchema, { page: "0" }), {
            name: "AppError",
        });
        assert.throws(() => validate(listFeedbacksQuerySchema, { location_type: "unknown" }), {
            name: "AppError",
        });
        assert.throws(() => validate(listFeedbacksQuerySchema, { start_date: "2026-02-30" }), {
            name: "AppError",
        });
        assert.throws(
            () =>
                validate(listFeedbacksQuerySchema, {
                    start_date: "2026-12-31",
                    end_date: "2026-01-01",
                }),
            { name: "AppError" },
        );
    });
});

void describe("buildDashboardEventWhere", () => {
    void it("excludes draft/cancelled events and translates collaborator=none vs named collaborator", () => {
        const mandiri = buildDashboardEventWhere({
            location_type: LocationType.javara_store_kemang,
            start_date: "2026-10-01",
            end_date: "2026-12-31",
            theme: "workshop_tasting",
            collaborator: "NONE",
        });

        assert.deepEqual(mandiri.where.status, { in: [...ACTIVE_DASHBOARD_EVENT_STATUSES] });
        assert.equal(mandiri.where.locationType, LocationType.javara_store_kemang);
        assert.deepEqual(mandiri.where.theme, { equals: "workshop_tasting", mode: "insensitive" });
        assert.deepEqual(mandiri.where.OR, [{ collaborator: null }, { collaborator: "" }]);
        assert.equal(mandiri.normalizedCollaborator, "none");

        const partner = buildDashboardEventWhere({
            location_type: "all",
            collaborator: "Kopi Tuku",
        });
        assert.equal(partner.where.locationType, undefined);
        assert.deepEqual(partner.where.collaborator, {
            equals: "Kopi Tuku",
            mode: "insensitive",
        });
        assert.equal(partner.normalizedCollaborator, "Kopi Tuku");
    });

    void it("matches theme exactly so theme=shop does not also match workshop_tasting", () => {
        const { where } = buildDashboardEventWhere({ theme: "shop" });

        assert.deepEqual(where.theme, { equals: "shop", mode: "insensitive" });
        assert.equal(
            (where.theme as Prisma.StringFilter).contains,
            undefined,
            "theme filter must not use substring matching",
        );
    });
});

void describe("getDashboardSummary service", () => {
    void it("aggregates KPI, location comparison, monthly trends, and events with unclassified exclusion", async () => {
        const events: DashboardEventRow[] = [
            {
                id: "evt-nov",
                title: "Workshop Fermentasi Pangan Nusantara",
                theme: "workshop_tasting",
                locationType: LocationType.javara_store_kemang,
                collaborator: null,
                status: EventStatus.completed,
                scheduledAt: new Date("2026-10-31T18:00:00.000Z"), // 2026-11-01 01:00 WIB -> 2026-11
                targetParticipants: 30,
                isSynthetic: true,
                _count: { registrations: 28 },
            },
            {
                id: "evt-oct",
                title: "Kolaborasi Kopi Nusantara",
                theme: "artisan_collab",
                locationType: LocationType.partner_location,
                collaborator: "Kopi Tuku",
                status: EventStatus.published,
                scheduledAt: new Date("2026-10-15T03:00:00.000Z"), // 2026-10-15 10:00 WIB -> 2026-10
                targetParticipants: 20,
                isSynthetic: false,
                _count: { registrations: 12 },
            },
        ];

        const attendanceRows: EventAttendanceCountRow[] = [
            { eventId: "evt-nov", count: 25 },
            { eventId: "evt-oct", count: 9 },
        ];

        const feedbackRows: EventFeedbackSentimentCountRow[] = [
            { eventId: "evt-nov", sentiment: Sentiment.positive, count: 9 },
            { eventId: "evt-nov", sentiment: Sentiment.negative, count: 1 },
            { eventId: "evt-nov", sentiment: null, count: 2 }, // unclassified: excluded from denominator
            { eventId: "evt-oct", sentiment: Sentiment.positive, count: 3 },
            { eventId: "evt-oct", sentiment: Sentiment.negative, count: 2 },
        ];

        let capturedWhere: Prisma.EventWhereInput | undefined;
        const repo = createMockRepository({
            async findActiveEvents(where) {
                capturedWhere = where;
                return events;
            },
            async countAttendedByEventIds() {
                return attendanceRows;
            },
            async countFeedbackSentimentsByEventIds() {
                return feedbackRows;
            },
        });

        const result = await getDashboardSummary({ location_type: "all" }, repo);

        assert.deepEqual(capturedWhere?.status, { in: [...ACTIVE_DASHBOARD_EVENT_STATUSES] });
        assert.equal(result.is_synthetic_data, true);
        assert.equal(result.data_label, DATA_LABEL_SYNTHETIC);
        assert.deepEqual(result.filters_applied, {
            location_type: "all",
            start_date: null,
            end_date: null,
            theme: null,
            collaborator: null,
        });

        // KPI totals: target=50, reg=40, att=34, fb=17, unclassified=2, classified=15, pos=12.
        // Attendance-based rates only use the completed event (target=30, reg=28, att=25).
        assert.deepEqual(result.kpi, {
            total_events: 2,
            total_target: 50,
            total_registrations: 40,
            total_attendances: 34,
            fill_rate: 0.8,
            attendance_rate: 0.8929,
            achievement_rate: 0.8333,
            no_show_rate: 0.1071,
            total_feedbacks: 17,
            unclassified_feedbacks: 2,
            positive_feedback_rate: 0.8,
        });

        assert.equal(result.location_comparison.length, 2);
        assert.deepEqual(result.location_comparison[0], {
            location_type: LocationType.javara_store_kemang,
            total_events: 1,
            fill_rate: 0.9333,
            attendance_rate: 0.8929,
            achievement_rate: 0.8333,
            positive_feedback_rate: 0.9,
        });
        assert.deepEqual(result.location_comparison[1], {
            location_type: LocationType.partner_location,
            total_events: 1,
            fill_rate: 0.6,
            attendance_rate: null,
            achievement_rate: null,
            positive_feedback_rate: 0.6,
        });

        // Trends sorted chronologically ascending in WIB
        assert.deepEqual(
            result.trends.map((t) => t.period),
            ["2026-10", "2026-11"],
        );
        assert.equal(result.trends[0]?.total_events, 1);
        assert.equal(result.trends[0]?.fill_rate, 0.6);
        assert.equal(result.trends[0]?.attendance_rate, null);
        assert.equal(result.trends[1]?.attendance_rate, 0.8929);
        assert.equal(result.trends[1]?.positive_feedback_rate, 0.9);

        // Events array includes agreed collaborator, status, and per-event feedback counts
        assert.equal(result.events.length, 2);
        assert.equal(result.events[0]?.id, "evt-nov");
        assert.equal(result.events[0]?.collaborator, null);
        assert.equal(result.events[0]?.status, EventStatus.completed);
        assert.equal(result.events[0]?.total_registrations, 28);
        assert.equal(result.events[0]?.total_attendances, 25);
        assert.equal(result.events[0]?.total_feedbacks, 12);
        assert.equal(result.events[0]?.positive_feedbacks, 9);
        assert.equal(result.events[0]?.negative_feedbacks, 1);
        assert.equal(result.events[0]?.unclassified_feedbacks, 2);
        assert.equal(result.events[1]?.collaborator, "Kopi Tuku");
        assert.equal(result.events[1]?.status, EventStatus.published);
        assert.equal(result.events[1]?.fill_rate, 0.6);
        assert.equal(result.events[1]?.attendance_rate, null);
        assert.equal(result.events[1]?.achievement_rate, null);
        assert.equal(result.events[1]?.total_feedbacks, 5);
        assert.equal(result.events[1]?.positive_feedbacks, 3);
        assert.equal(result.events[1]?.negative_feedbacks, 2);
        assert.equal(result.events[1]?.unclassified_feedbacks, 0);

        // Sum of per-event feedback counts equals top-level KPI totals
        const sumTotalFeedbacks = result.events.reduce((acc, ev) => acc + ev.total_feedbacks, 0);
        const sumUnclassifiedFeedbacks = result.events.reduce(
            (acc, ev) => acc + ev.unclassified_feedbacks,
            0,
        );
        assert.equal(sumTotalFeedbacks, result.kpi.total_feedbacks);
        assert.equal(sumUnclassifiedFeedbacks, result.kpi.unclassified_feedbacks);
    });

    void it("keeps published and ongoing events out of attendance-based rates", async () => {
        const baseEvent = {
            theme: "workshop_tasting",
            locationType: LocationType.javara_store_kemang,
            collaborator: null,
            scheduledAt: new Date("2026-12-01T03:00:00.000Z"),
            isSynthetic: true,
        };
        const events: DashboardEventRow[] = [
            {
                ...baseEvent,
                id: "evt-done",
                title: "Event Selesai",
                status: EventStatus.completed,
                targetParticipants: 40,
                _count: { registrations: 40 },
            },
            {
                ...baseEvent,
                id: "evt-open",
                title: "Event Dibuka",
                status: EventStatus.published,
                targetParticipants: 40,
                _count: { registrations: 30 },
            },
            {
                ...baseEvent,
                id: "evt-live",
                title: "Event Berlangsung",
                status: EventStatus.ongoing,
                targetParticipants: 20,
                _count: { registrations: 20 },
            },
        ];

        const repo = createMockRepository({
            async findActiveEvents() {
                return events;
            },
            async countAttendedByEventIds() {
                return [
                    { eventId: "evt-done", count: 32 },
                    { eventId: "evt-live", count: 5 },
                ];
            },
        });

        const result = await getDashboardSummary({ location_type: "all" }, repo);

        // Counts and fill rate still cover every active event.
        assert.equal(result.kpi.total_registrations, 90);
        assert.equal(result.kpi.total_attendances, 37);
        assert.equal(result.kpi.fill_rate, 0.9);
        // Rates use only the completed event: 32/40 attended, target 40.
        assert.equal(result.kpi.attendance_rate, 0.8);
        assert.equal(result.kpi.achievement_rate, 0.8);
        assert.equal(result.kpi.no_show_rate, 0.2);
        assert.equal(result.trends[0]?.attendance_rate, 0.8);

        const byId = new Map(result.events.map((event) => [event.id, event]));
        assert.equal(byId.get("evt-done")?.attendance_rate, 0.8);
        assert.equal(byId.get("evt-open")?.attendance_rate, null);
        assert.equal(byId.get("evt-open")?.achievement_rate, null);
        assert.equal(byId.get("evt-live")?.total_attendances, 5);
        assert.equal(byId.get("evt-live")?.attendance_rate, null);
        assert.equal(byId.get("evt-live")?.total_feedbacks, 0);
        assert.equal(byId.get("evt-live")?.positive_feedbacks, 0);
        assert.equal(byId.get("evt-live")?.negative_feedbacks, 0);
        assert.equal(byId.get("evt-live")?.unclassified_feedbacks, 0);
    });

    void it("returns null attendance-based rates when no completed event matches", async () => {
        const repo = createMockRepository({
            async findActiveEvents() {
                return [
                    {
                        id: "evt-open",
                        title: "Event Dibuka",
                        theme: "workshop_tasting",
                        locationType: LocationType.partner_location,
                        collaborator: null,
                        status: EventStatus.published,
                        scheduledAt: new Date("2026-12-20T03:00:00.000Z"),
                        targetParticipants: 25,
                        isSynthetic: false,
                        _count: { registrations: 10 },
                    },
                ];
            },
        });

        const result = await getDashboardSummary({ location_type: "all" }, repo);

        assert.equal(result.kpi.fill_rate, 0.4);
        assert.equal(result.kpi.attendance_rate, null);
        assert.equal(result.kpi.achievement_rate, null);
        assert.equal(result.kpi.no_show_rate, null);
    });

    void it("handles empty results and single-location filter without NaN or Infinity", async () => {
        const repo = createMockRepository();

        const emptyAll = await getDashboardSummary({ location_type: "all" }, repo);
        assert.equal(emptyAll.is_synthetic_data, false);
        assert.equal(emptyAll.data_label, DATA_LABEL_ACTUAL);
        assert.equal(emptyAll.kpi.total_events, 0);
        assert.equal(emptyAll.kpi.fill_rate, null);
        assert.equal(emptyAll.kpi.attendance_rate, null);
        assert.equal(emptyAll.kpi.achievement_rate, null);
        assert.equal(emptyAll.kpi.no_show_rate, null);
        assert.equal(emptyAll.kpi.positive_feedback_rate, null);
        assert.equal(emptyAll.location_comparison.length, 2);
        assert.deepEqual(emptyAll.trends, []);
        assert.deepEqual(emptyAll.events, []);

        const filteredKemang = await getDashboardSummary(
            { location_type: LocationType.javara_store_kemang },
            repo,
        );
        assert.equal(filteredKemang.location_comparison.length, 1);
        assert.equal(
            filteredKemang.location_comparison[0]?.location_type,
            LocationType.javara_store_kemang,
        );
    });
});

void describe("listFeedbacks service", () => {
    void it("computes full event summary while paginating sentiment-filtered items", async () => {
        const sentimentRows: FeedbackSentimentCountRow[] = [
            { sentiment: Sentiment.positive, count: 34 },
            { sentiment: Sentiment.negative, count: 6 },
            { sentiment: null, count: 2 },
        ];

        const negativeItems: FeedbackItemRow[] = [
            {
                id: "fb-102",
                eventId: "evt-001",
                feedbackText: "Ruangan agak panas dan mulai sedikit terlambat dari jadwal.",
                sentiment: Sentiment.negative,
                confidence: 0.88,
                submittedAt: new Date("2026-12-06T04:15:00.000Z"),
                event: { title: "Workshop Fermentasi Pangan Nusantara" },
            },
        ];

        let capturedSummaryWhere: Prisma.FeedbackWhereInput | undefined;
        let capturedItemWhere: Prisma.FeedbackWhereInput | undefined;
        let capturedSkip = -1;
        let capturedTake = -1;

        const repo = createMockRepository({
            async countFeedbackSentiments(where) {
                capturedSummaryWhere = where;
                return sentimentRows;
            },
            async countFeedbackItems(where) {
                capturedItemWhere = where;
                return 6;
            },
            async findFeedbackItems({ where, skip, take }) {
                capturedItemWhere = where;
                capturedSkip = skip;
                capturedTake = take;
                return negativeItems;
            },
        });

        const result = await listFeedbacks(
            {
                event_id: "evt-001",
                sentiment: SentimentFilter.negative,
                limit: 5,
                page: 2,
            },
            { requireEventExists: true },
            repo,
        );

        assert.deepEqual(capturedSummaryWhere, { eventId: "evt-001" });
        assert.deepEqual(capturedItemWhere, {
            eventId: "evt-001",
            sentiment: Sentiment.negative,
        });
        assert.equal(capturedSkip, 5);
        assert.equal(capturedTake, 5);

        assert.equal(result.classification_label, FEEDBACK_CLASSIFICATION_LABEL);
        assert.deepEqual(result.summary, {
            total: 42,
            positive: 34,
            negative: 6,
            unclassified: 2,
            positive_feedback_rate: 0.85,
        });
        assert.deepEqual(result.items, [
            {
                id: "fb-102",
                event_id: "evt-001",
                event_title: "Workshop Fermentasi Pangan Nusantara",
                text: "Ruangan agak panas dan mulai sedikit terlambat dari jadwal.",
                sentiment: Sentiment.negative,
                confidence: 0.88,
                created_at: "2026-12-06T04:15:00.000Z",
            },
        ]);
        assert.deepEqual(result.pagination, {
            page: 2,
            limit: 5,
            total_items: 6,
            total_pages: 2,
        });
    });

    void it("maps sentiment=unclassified to sentiment=null and returns null sentiment/confidence", async () => {
        let capturedItemWhere: Prisma.FeedbackWhereInput | undefined;
        const repo = createMockRepository({
            async countFeedbackSentiments() {
                return [{ sentiment: null, count: 1 }];
            },
            async countFeedbackItems(where) {
                capturedItemWhere = where;
                return 1;
            },
            async findFeedbackItems() {
                return [
                    {
                        id: "fb-unclassified",
                        eventId: "evt-002",
                        feedbackText: "Terima kasih atas acaranya.",
                        sentiment: null,
                        confidence: null,
                        submittedAt: new Date("2026-12-07T02:00:00.000Z"),
                        event: { title: "Kelas Rempah Nusantara" },
                    },
                ];
            },
        });

        const result = await listFeedbacks(
            { sentiment: SentimentFilter.unclassified, limit: 20, page: 1 },
            {},
            repo,
        );

        assert.deepEqual(capturedItemWhere, { sentiment: null });
        assert.equal(result.summary.unclassified, 1);
        assert.equal(result.summary.positive_feedback_rate, null);
        assert.equal(result.items[0]?.sentiment, null);
        assert.equal(result.items[0]?.confidence, null);
    });

    void it("reuses buildDashboardEventWhere for dashboard filters on summary and items", async () => {
        const expectedEventWhere = buildDashboardEventWhere({
            location_type: LocationType.javara_store_kemang,
            start_date: "2026-10-01",
            end_date: "2026-12-31",
            theme: "workshop",
            collaborator: "none",
        }).where;

        let capturedSummaryWhere: Prisma.FeedbackWhereInput | undefined;
        let capturedCountWhere: Prisma.FeedbackWhereInput | undefined;
        let capturedFindWhere: Prisma.FeedbackWhereInput | undefined;

        const repo = createMockRepository({
            async countFeedbackSentiments(where) {
                capturedSummaryWhere = where;
                return [
                    { sentiment: Sentiment.positive, count: 9 },
                    { sentiment: Sentiment.negative, count: 1 },
                    { sentiment: null, count: 2 },
                ];
            },
            async countFeedbackItems(where) {
                capturedCountWhere = where;
                return 1;
            },
            async findFeedbackItems({ where }) {
                capturedFindWhere = where;
                return [
                    {
                        id: "fb-filtered-1",
                        eventId: "evt-nov",
                        feedbackText: "Ruangan agak sempit saat sesi penuh.",
                        sentiment: Sentiment.negative,
                        confidence: 0.91,
                        submittedAt: new Date("2026-11-02T04:00:00.000Z"),
                        event: { title: "Workshop Fermentasi Pangan Nusantara" },
                    },
                ];
            },
        });

        const result = await listFeedbacks(
            {
                sentiment: SentimentFilter.negative,
                location_type: LocationType.javara_store_kemang,
                start_date: "2026-10-01",
                end_date: "2026-12-31",
                theme: "workshop",
                collaborator: "none",
                page: 1,
                limit: 5,
            },
            {},
            repo,
        );

        assert.deepEqual(capturedSummaryWhere, { event: expectedEventWhere });
        assert.deepEqual(capturedCountWhere, {
            event: expectedEventWhere,
            sentiment: Sentiment.negative,
        });
        assert.deepEqual(capturedFindWhere, {
            event: expectedEventWhere,
            sentiment: Sentiment.negative,
        });
        assert.deepEqual(result.summary, {
            total: 12,
            positive: 9,
            negative: 1,
            unclassified: 2,
            positive_feedback_rate: 0.9,
        });
        assert.equal(result.pagination.total_items, 1);
    });

    void it("applies active-event filter when location_type=all is passed and combines with event_id", async () => {
        let capturedSummaryWhere: Prisma.FeedbackWhereInput | undefined;
        const repo = createMockRepository({
            async countFeedbackSentiments(where) {
                capturedSummaryWhere = where;
                return [];
            },
        });

        await listFeedbacks(
            {
                event_id: "evt-001",
                location_type: "all",
                page: 1,
                limit: 10,
            },
            {},
            repo,
        );

        assert.deepEqual(capturedSummaryWhere, {
            eventId: "evt-001",
            event: {
                status: { in: [...ACTIVE_DASHBOARD_EVENT_STATUSES] },
            },
        });
    });

    void it("throws 404 EVENT_NOT_FOUND when scoped event does not exist", async () => {
        const repo = createMockRepository({
            async findEventExists() {
                return false;
            },
        });

        await assert.rejects(
            () =>
                listFeedbacks(
                    { event_id: "missing-event", limit: 20, page: 1 },
                    { requireEventExists: true },
                    repo,
                ),
            (err: unknown) => {
                assert.ok(err instanceof AppError);
                assert.equal(err.statusCode, 404);
                assert.equal(err.code, ErrorCode.NOT_FOUND);
                assert.equal(err.message, errors.EVENT_NOT_FOUND.message);
                return true;
            },
        );
    });
});

void describe("dashboard & feedback HTTP routes and OpenAPI spec", () => {
    let server: http.Server;
    let baseUrl: string;
    let validToken: string;

    before(async () => {
        const [{ createApp }, { signAdminToken }] = await Promise.all([
            import("../src/app"),
            import("../src/services/auth.service"),
        ]);

        const app = createApp();
        server = http.createServer(app);
        await new Promise<void>((resolve) => {
            server.listen(0, "127.0.0.1", () => resolve());
        });

        const address = server.address() as AddressInfo;
        baseUrl = `http://127.0.0.1:${address.port}`;
        validToken = signAdminToken({
            id: "00000000-0000-4000-8000-000000000001",
            email: "admin@javara.co.id",
            name: "Admin Javara",
        }).token;
    });

    after(async () => {
        await new Promise<void>((resolve, reject) => {
            server.close((err) => {
                if (err) reject(err);
                else resolve();
            });
        });
    });

    void it("rejects unauthenticated requests on dashboard and feedback endpoints with 401", async () => {
        const paths = [
            "/api/v1/dashboard/summary",
            "/api/v1/feedbacks",
            "/api/v1/events/evt-1/feedbacks",
        ];

        for (const path of paths) {
            const res = await fetch(`${baseUrl}${path}`);
            const body = (await res.json()) as ApiErrorPayload;
            assert.equal(res.status, 401, `GET ${path} should require admin auth`);
            assert.equal(body.error?.code, ErrorCode.UNAUTHORIZED);
        }
    });

    void it("returns 422 VALIDATION_ERROR for invalid dashboard and feedback query parameters", async () => {
        const invalidUrls = [
            "/api/v1/dashboard/summary?start_date=2026-12-31&end_date=2026-01-01",
            "/api/v1/dashboard/summary?location_type=invalid",
            "/api/v1/feedbacks?sentiment=neutral",
            "/api/v1/feedbacks?limit=500",
            "/api/v1/feedbacks?location_type=invalid",
            "/api/v1/feedbacks?start_date=2026-02-30",
            "/api/v1/feedbacks?start_date=2026-12-31&end_date=2026-01-01",
            "/api/v1/events/evt-1/feedbacks?page=0",
        ];

        for (const url of invalidUrls) {
            const res = await fetch(`${baseUrl}${url}`, {
                headers: { Authorization: `Bearer ${validToken}` },
            });
            const body = (await res.json()) as ApiErrorPayload;
            assert.equal(res.status, 422, `GET ${url} should fail Joi validation`);
            assert.equal(body.error?.code, ErrorCode.VALIDATION_ERROR);
        }
    });

    void it("exposes dashboard and feedback endpoints in OpenAPI specification", async () => {
        const res = await fetch(`${baseUrl}/api/v1/docs/openapi.json`);
        assert.equal(res.status, 200);
        const spec = (await res.json()) as {
            paths?: Record<string, Record<string, { parameters?: Array<{ name?: string }> }>>;
            components?: {
                schemas?: Record<
                    string,
                    { required?: string[]; properties?: Record<string, unknown> }
                >;
            };
        };

        assert.ok(spec.paths?.["/dashboard/summary"]?.["get"]);
        assert.ok(spec.paths?.["/feedbacks"]?.["get"]);
        assert.ok(spec.paths?.["/events/{eventId}/feedbacks"]?.["get"]);

        const eventMetricsSchema = spec.components?.schemas?.["DashboardEventMetricsItem"];
        for (const field of [
            "total_feedbacks",
            "positive_feedbacks",
            "negative_feedbacks",
            "unclassified_feedbacks",
        ]) {
            assert.ok(
                eventMetricsSchema?.required?.includes(field),
                `DashboardEventMetricsItem.required should include ${field}`,
            );
            assert.ok(
                eventMetricsSchema?.properties?.[field],
                `DashboardEventMetricsItem.properties should include ${field}`,
            );
        }

        const feedbackParamNames = (spec.paths?.["/feedbacks"]?.["get"]?.parameters ?? []).map(
            (param) => param.name,
        );
        for (const param of ["location_type", "start_date", "end_date", "theme", "collaborator"]) {
            assert.ok(
                feedbackParamNames.includes(param),
                `GET /feedbacks OpenAPI parameters should include ${param}`,
            );
        }
    });
});

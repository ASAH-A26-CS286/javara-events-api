import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Prisma } from "@prisma/client";
import { EventStatus, LocationType } from "../src/constants/enums";
import {
    EventListRepository,
    EventWithRegistrationCount,
    listEvents,
    splitPageAcrossSegments,
    startOfTodayWibUtc,
} from "../src/services/event.service";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-event-list-ordering";

// 19 Des 2026 14:00 WIB.
const NOW = new Date("2026-12-19T07:00:00.000Z");

function makeEvent(id: string, scheduledAt: string): EventWithRegistrationCount {
    return {
        id,
        title: `Event ${id}`,
        theme: "Workshop",
        description: null,
        scheduledAt: new Date(scheduledAt),
        locationType: LocationType.offline,
        locationName: "Javara Kemang",
        collaborator: null,
        targetParticipants: 20,
        status: EventStatus.published,
        isSynthetic: true,
        createdAt: new Date("2026-11-01T00:00:00.000Z"),
        updatedAt: new Date("2026-11-01T00:00:00.000Z"),
        _count: { registrations: 0 },
    };
}

const EVENTS = [
    makeEvent("past_old", "2026-11-01T03:00:00.000Z"),
    makeEvent("past_recent", "2026-12-18T03:00:00.000Z"),
    makeEvent("today_morning", "2026-12-19T02:00:00.000Z"),
    makeEvent("future_far", "2027-01-10T03:00:00.000Z"),
    makeEvent("future_near", "2026-12-21T03:00:00.000Z"),
];

/** Repository in-memory yang hanya memahami bentuk `where`/`orderBy` yang dipakai listEvents. */
function inMemoryRepo(events: EventWithRegistrationCount[]): EventListRepository {
    function matches(event: EventWithRegistrationCount, where: Prisma.EventWhereInput): boolean {
        const and = (where.AND ?? []) as Prisma.EventWhereInput[];
        return and.every((clause) => {
            const range = clause.scheduledAt as { gte?: Date; lt?: Date } | undefined;
            if (range?.gte && event.scheduledAt < range.gte) return false;
            if (range?.lt && event.scheduledAt >= range.lt) return false;
            return true;
        });
    }

    return {
        countEvents(where) {
            return Promise.resolve(events.filter((e) => matches(e, where)).length);
        },
        findEvents({ where, orderBy, skip, take }) {
            const direction = (orderBy[0] as { scheduledAt: "asc" | "desc" }).scheduledAt;
            const sorted = events
                .filter((e) => matches(e, where))
                .sort((a, b) => {
                    const diff = a.scheduledAt.getTime() - b.scheduledAt.getTime();
                    return (direction === "asc" ? diff : -diff) || a.id.localeCompare(b.id);
                });
            return Promise.resolve(sorted.slice(skip, skip + take));
        },
    };
}

void describe("startOfTodayWibUtc", () => {
    void it("returns 00:00 WIB of the current WIB day", () => {
        assert.equal(startOfTodayWibUtc(NOW).toISOString(), "2026-12-18T17:00:00.000Z");
    });

    void it("rolls over to the next WIB day after 17:00 UTC", () => {
        const lateUtc = new Date("2026-12-19T18:30:00.000Z"); // 20 Des 01:30 WIB
        assert.equal(startOfTodayWibUtc(lateUtc).toISOString(), "2026-12-19T17:00:00.000Z");
    });
});

void describe("splitPageAcrossSegments", () => {
    void it("serves the window entirely from the first segment", () => {
        assert.deepEqual(splitPageAcrossSegments(0, 2, 5), {
            first: { skip: 0, take: 2 },
            second: { skip: 0, take: 0 },
        });
    });

    void it("spans both segments at the boundary", () => {
        assert.deepEqual(splitPageAcrossSegments(2, 2, 3), {
            first: { skip: 2, take: 1 },
            second: { skip: 0, take: 1 },
        });
    });

    void it("serves the window entirely from the second segment", () => {
        assert.deepEqual(splitPageAcrossSegments(6, 2, 3), {
            first: { skip: 3, take: 0 },
            second: { skip: 3, take: 2 },
        });
    });
});

void describe("listEvents ordering", () => {
    const repo = inMemoryRepo(EVENTS);

    void it("lists upcoming events nearest-first, then past events most-recent-first", async () => {
        const result = await listEvents({ page: 1, limit: 10 }, repo, NOW);
        assert.deepEqual(
            result.items.map((e) => e.id),
            ["today_morning", "future_near", "future_far", "past_recent", "past_old"],
        );
        assert.equal(result.pagination.total_items, 5);
    });

    void it("keeps the order consistent across pages, with past events on the last page", async () => {
        const pages = await Promise.all(
            [1, 2, 3].map((page) => listEvents({ page, limit: 2 }, repo, NOW)),
        );
        assert.deepEqual(
            pages.map((p) => p.items.map((e) => e.id)),
            [["today_morning", "future_near"], ["future_far", "past_recent"], ["past_old"]],
        );
        assert.equal(pages[0].pagination.total_pages, 3);
    });

    void it("returns an empty page beyond the last one", async () => {
        const result = await listEvents({ page: 4, limit: 2 }, repo, NOW);
        assert.deepEqual(result.items, []);
    });
});

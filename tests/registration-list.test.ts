import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import type { Pool } from "pg";
import { EventStatus, LocationType, TelegramStatus } from "../src/constants/enums";
import { AppError, ErrorCode, errors } from "../src/constants/errors";
import { prisma } from "../src/lib/prisma";
import { validate } from "../src/lib/validate";
import {
    RegistrationListRepository,
    RegistrationSummary,
    buildRegistrationListWhere,
    listRegistrationsByEvent,
    serializeRegistrationListItem,
} from "../src/services/registration.service";
import { listRegistrationsQuerySchema } from "../src/validators/registration.validator";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-registration-list";

const baseRecord = {
    id: "reg_001",
    eventId: "evt_001",
    userName: "Rina Kartika",
    userContact: "rina@example.com",
    telegramOptIn: false,
    telegramLinkToken: null,
    telegramLink: null,
    remindedAt: null,
    feedbackRequestedAt: null,
    registeredAt: new Date("2026-12-06T10:00:00.000Z"),
    attendance: null,
};

void describe("serializeRegistrationListItem", () => {
    void it("reports is_attended=false and attended_at=null when no Attendance row exists", () => {
        const item = serializeRegistrationListItem(baseRecord);
        assert.equal(item.is_attended, false);
        assert.equal(item.attended_at, null);
    });

    void it("reports attendance from the Attendance row", () => {
        const attendedAt = new Date("2026-12-07T03:00:00.000Z");
        const item = serializeRegistrationListItem({
            ...baseRecord,
            attendance: { isAttended: true, attendedAt },
        });
        assert.equal(item.is_attended, true);
        assert.equal(item.attended_at, attendedAt.toISOString());
    });

    void it("derives telegram_status linked / pending / none", () => {
        const linked = serializeRegistrationListItem({
            ...baseRecord,
            telegramOptIn: true,
            telegramLink: { id: "tl_1" },
        });
        const pending = serializeRegistrationListItem({ ...baseRecord, telegramOptIn: true });
        const none = serializeRegistrationListItem({ ...baseRecord, telegramOptIn: false });
        assert.equal(linked.telegram_status, TelegramStatus.linked);
        assert.equal(pending.telegram_status, TelegramStatus.pending);
        assert.equal(none.telegram_status, TelegramStatus.none);
    });

    void it("keeps every existing field and never exposes the link token", () => {
        const item = serializeRegistrationListItem({ ...baseRecord, telegramLinkToken: "secret" });
        for (const key of [
            "id",
            "event_id",
            "user_name",
            "user_contact",
            "telegram_opt_in",
            "telegram_linked",
            "reminded_at",
            "feedback_requested_at",
            "registered_at",
        ]) {
            assert.ok(key in item, `missing ${key}`);
        }
        assert.equal("telegram_link_token" in item, false);
    });
});

void describe("buildRegistrationListWhere", () => {
    void it("is_attended=false matches registrants without Attendance or with isAttended=false", () => {
        const where = buildRegistrationListWhere("evt_1", { is_attended: false });
        assert.deepEqual(where, {
            eventId: "evt_1",
            AND: [
                {
                    OR: [
                        { attendance: { is: null } },
                        { attendance: { is: { isAttended: false } } },
                    ],
                },
            ],
        });
    });

    void it("keeps search and is_attended=false as separate AND clauses so neither OR overwrites the other", () => {
        const where = buildRegistrationListWhere("evt_1", {
            is_attended: false,
            search: "  ani ",
            telegram_opt_in: true,
        });
        assert.equal(where.telegramOptIn, true);
        assert.ok(Array.isArray(where.AND));
        assert.equal(where.AND.length, 2);
        assert.equal(where.OR, undefined);
    });

    void it("is_attended=true requires an Attendance row with isAttended=true", () => {
        const where = buildRegistrationListWhere("evt_1", { is_attended: true });
        assert.deepEqual(where, { eventId: "evt_1", attendance: { is: { isAttended: true } } });
    });
});

void describe("listRegistrationsByEvent with a stub repository", () => {
    const summary: RegistrationSummary = {
        total: 24,
        attended: 8,
        telegram_linked: 14,
        telegram_pending: 5,
    };

    function makeRepo(overrides: Partial<RegistrationListRepository> = {}) {
        const summaryCalls: string[] = [];
        const repo: RegistrationListRepository = {
            findEventExists: () => Promise.resolve(true),
            countRegistrations: () => Promise.resolve(0),
            findRegistrations: () => Promise.resolve([]),
            countSummary: (eventId) => {
                summaryCalls.push(eventId);
                return Promise.resolve(summary);
            },
            ...overrides,
        };
        return { repo, summaryCalls };
    }

    void it("returns { items, pagination, summary } and asks the summary only for the event id", async () => {
        const { repo, summaryCalls } = makeRepo({ countRegistrations: () => Promise.resolve(7) });
        const result = await listRegistrationsByEvent(
            "evt_1",
            { page: 2, limit: 3, is_attended: false, search: "ani" },
            repo,
        );
        assert.deepEqual(Object.keys(result), ["items", "pagination", "summary"]);
        assert.deepEqual(result.pagination, { page: 2, limit: 3, total_items: 7, total_pages: 3 });
        assert.deepEqual(result.summary, summary);
        assert.deepEqual(summaryCalls, ["evt_1"]);
    });

    void it("throws EVENT_NOT_FOUND for an unknown event", async () => {
        const { repo } = makeRepo({ findEventExists: () => Promise.resolve(false) });
        await assert.rejects(
            listRegistrationsByEvent("missing", { page: 1, limit: 20 }, repo),
            (err) => err instanceof AppError && err.code === errors.EVENT_NOT_FOUND.code,
        );
    });
});

void describe("listRegistrationsQuerySchema is_attended", () => {
    void it("accepts true/false strings and rejects non-boolean values", () => {
        assert.equal(
            (
                validate(listRegistrationsQuerySchema, { is_attended: "false" }) as {
                    is_attended: boolean;
                }
            ).is_attended,
            false,
        );
        for (const value of ["yes", "2", "abc"]) {
            assert.throws(
                () => validate(listRegistrationsQuerySchema, { is_attended: value }),
                (err) => err instanceof AppError && err.code === errors.VALIDATION_ERROR.code,
            );
        }
    });
});

void describe("GET /events/:eventId/registrations over HTTP", () => {
    let server: http.Server;
    let baseUrl = "";
    let adminToken = "";

    before(async () => {
        const [{ createApp }, { signAdminToken }] = await Promise.all([
            import("../src/app"),
            import("../src/services/auth.service"),
        ]);
        server = http.createServer(createApp());
        await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
        baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        adminToken = signAdminToken({
            id: "00000000-0000-4000-8000-000000000001",
            email: "admin@javara.co.id",
            name: "Admin Javara",
        }).token;
    });

    after(async () => {
        await new Promise<void>((resolve, reject) =>
            server.close((err) => (err ? reject(err) : resolve())),
        );
    });

    void it("returns 422 VALIDATION_ERROR when is_attended is not a boolean", async () => {
        const res = await fetch(`${baseUrl}/api/v1/events/evt-1/registrations?is_attended=maybe`, {
            headers: { Authorization: `Bearer ${adminToken}` },
        });
        const body = (await res.json()) as {
            error?: { code?: string; details?: Array<{ field: string }> };
        };
        assert.equal(res.status, 422);
        assert.equal(body.error?.code, ErrorCode.VALIDATION_ERROR);
        assert.ok(body.error?.details?.some((d) => d.field === "is_attended"));
    });
});

/**
 * Tes integrasi ke Postgres (DATABASE_URL). Membuat event sementara beserta pendaftarnya lalu
 * menghapusnya kembali (cascade). Dilewati otomatis bila database tidak bisa dihubungi.
 */
void describe("listRegistrationsByEvent against Postgres", () => {
    const eventId = `test-reglist-${crypto.randomUUID()}`;
    let dbAvailable = false;
    const ids: Record<string, string> = {};

    // Kontak sengaja tidak mengandung "ba" agar pencarian "ba" hanya cocok ke nama.
    const fixtures = [
        { key: "ani", name: "Ani Hadir", optIn: true, linked: true, attendance: true },
        { key: "budi", name: "Budi Batal", optIn: false, linked: false, attendance: false },
        { key: "citra", name: "Citra Baru", optIn: true, linked: false, attendance: null },
        { key: "dewi", name: "Dewi Baru", optIn: false, linked: false, attendance: null },
        { key: "eko", name: "Eko Hadir", optIn: true, linked: false, attendance: true },
        { key: "bayu", name: "Bayu Baru", optIn: true, linked: true, attendance: null },
    ] as const;

    const expectedSummary: RegistrationSummary = {
        total: 6,
        attended: 2,
        telegram_linked: 2,
        telegram_pending: 2,
    };

    before(async () => {
        try {
            await Promise.race([
                prisma.$queryRaw`SELECT 1`,
                new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000)),
            ]);
            dbAvailable = true;
        } catch {
            return;
        }

        await prisma.event.create({
            data: {
                id: eventId,
                title: "Tes daftar pendaftar",
                theme: "Tes",
                scheduledAt: new Date("2026-12-20T03:00:00.000Z"),
                locationType: LocationType.javara_store_kemang,
                locationName: "Ruang tes",
                targetParticipants: 10,
                status: EventStatus.published,
            },
        });

        for (const [index, f] of fixtures.entries()) {
            const reg = await prisma.registration.create({
                data: {
                    eventId,
                    userName: f.name,
                    userContact: `reglist-${index}-${eventId}@example.test`,
                    telegramOptIn: f.optIn,
                    // Urutan registeredAt menurun: ani paling baru.
                    registeredAt: new Date(Date.UTC(2026, 11, 10, 10 - index)),
                },
            });
            ids[f.key] = reg.id;
            if (f.linked) {
                await prisma.telegramLink.create({
                    data: { registrationId: reg.id, chatId: `chat-${reg.id}` },
                });
            }
            if (f.attendance !== null) {
                await prisma.attendance.create({
                    data: {
                        registrationId: reg.id,
                        eventId,
                        isAttended: f.attendance,
                        attendedAt: f.attendance ? new Date("2026-12-20T03:30:00.000Z") : null,
                    },
                });
            }
        }
    });

    after(async () => {
        if (dbAvailable) {
            await prisma.event.deleteMany({ where: { id: eventId } });
        }
        await prisma.$disconnect();
        // `$disconnect` tidak menutup Pool pg milik adapter; tanpa ini proses tes menunggu idle timeout.
        await (globalThis as { pgPool?: Pool }).pgPool?.end();
    });

    const list = (query: Record<string, unknown>) =>
        listRegistrationsByEvent(eventId, { page: 1, limit: 20, ...query });

    void it("1. registrant without an Attendance row is is_attended=false and listed under is_attended=false", async (t) => {
        if (!dbAvailable) return t.skip("database tidak tersedia");
        const all = await list({});
        const citra = all.items.find((i) => i.id === ids.citra);
        assert.equal(citra?.is_attended, false);
        assert.equal(citra?.attended_at, null);

        const notAttended = await list({ is_attended: false });
        assert.ok(notAttended.items.some((i) => i.id === ids.citra));
        assert.ok(notAttended.items.some((i) => i.id === ids.dewi));
    });

    void it("2. registrant with Attendance isAttended=false (check-in cancelled) is listed under is_attended=false", async (t) => {
        if (!dbAvailable) return t.skip("database tidak tersedia");
        const notAttended = await list({ is_attended: false });
        assert.ok(notAttended.items.some((i) => i.id === ids.budi));
        assert.deepEqual(
            notAttended.items.map((i) => i.id).sort(),
            [ids.budi, ids.citra, ids.dewi, ids.bayu].sort(),
        );
    });

    void it("3. is_attended=true lists only attendees", async (t) => {
        if (!dbAvailable) return t.skip("database tidak tersedia");
        const attended = await list({ is_attended: true });
        assert.deepEqual(
            attended.items.map((i) => i.id),
            [ids.ani, ids.eko],
        );
        assert.ok(attended.items.every((i) => i.is_attended && i.attended_at !== null));
        assert.equal(attended.pagination.total_items, 2);
    });

    void it("4. is_attended + search + page/limit give correct total_items and total_pages", async (t) => {
        if (!dbAvailable) return t.skip("database tidak tersedia");
        // "ba" cocok ke Budi Batal, Citra Baru, Dewi Baru, Bayu Baru (semuanya belum hadir).
        const page1 = await list({ is_attended: false, search: "BA", limit: 3, page: 1 });
        const page2 = await list({ is_attended: false, search: "BA", limit: 3, page: 2 });
        assert.deepEqual(page1.pagination, { page: 1, limit: 3, total_items: 4, total_pages: 2 });
        assert.deepEqual(page2.pagination, { page: 2, limit: 3, total_items: 4, total_pages: 2 });
        assert.deepEqual(
            [...page1.items, ...page2.items].map((i) => i.id),
            [ids.budi, ids.citra, ids.dewi, ids.bayu],
        );

        const withOptIn = await list({ is_attended: false, search: "baru", telegram_opt_in: true });
        assert.deepEqual(
            withOptIn.items.map((i) => i.id),
            [ids.citra, ids.bayu],
        );
    });

    void it("5. summary is identical with or without filters, search and paging", async (t) => {
        if (!dbAvailable) return t.skip("database tidak tersedia");
        const variants = [
            {},
            { is_attended: true },
            { is_attended: false, search: "ba", limit: 1, page: 3 },
            { telegram_opt_in: false },
            { search: "tidak-ada-yang-cocok" },
            { page: 99 },
        ];
        for (const query of variants) {
            const result = await list(query);
            assert.deepEqual(result.summary, expectedSummary, JSON.stringify(query));
        }
    });

    void it("6. telegram_status is linked / pending / none from real relations", async (t) => {
        if (!dbAvailable) return t.skip("database tidak tersedia");
        const { items } = await list({});
        const status = Object.fromEntries(items.map((i) => [i.id, i.telegram_status]));
        assert.equal(status[ids.ani], TelegramStatus.linked);
        assert.equal(status[ids.bayu], TelegramStatus.linked);
        assert.equal(status[ids.citra], TelegramStatus.pending);
        assert.equal(status[ids.eko], TelegramStatus.pending);
        assert.equal(status[ids.budi], TelegramStatus.none);
        assert.equal(status[ids.dewi], TelegramStatus.none);
    });
});

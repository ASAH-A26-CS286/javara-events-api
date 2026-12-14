import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import Joi from "joi";
import { AppError, ErrorCode, errors } from "../src/constants/errors";
import { openApiSpec } from "../src/docs/openapi";
import {
    DEFAULT_PAGE_LIMIT,
    MAX_PAGE,
    MAX_PAGE_LIMIT,
    buildPaginationMeta,
    paginate,
    toSkipTake,
} from "../src/lib/pagination";
import { validate } from "../src/lib/validate";
import { listAttendancesQuerySchema } from "../src/validators/attendance.validator";
import { listEventsQuerySchema } from "../src/validators/event.validator";
import { listPromoDraftsQuerySchema } from "../src/validators/promo-draft.validator";
import { listRegistrationsQuerySchema } from "../src/validators/registration.validator";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-pagination";

const LIST_QUERY_SCHEMAS: Array<[string, Joi.Schema]> = [
    ["listEventsQuerySchema", listEventsQuerySchema],
    ["listRegistrationsQuerySchema", listRegistrationsQuerySchema],
    ["listAttendancesQuerySchema", listAttendancesQuerySchema],
    ["listPromoDraftsQuerySchema", listPromoDraftsQuerySchema],
];

function isValidationError(err: unknown) {
    return err instanceof AppError && err.code === errors.VALIDATION_ERROR.code;
}

void describe("pagination helpers", () => {
    void it("converts page/limit into Prisma skip/take", () => {
        assert.deepEqual(toSkipTake({ page: 1, limit: 20 }), { skip: 0, take: 20 });
        assert.deepEqual(toSkipTake({ page: 3, limit: 25 }), { skip: 50, take: 25 });
    });

    void it("builds pagination meta, rounding total_pages up and returning 0 pages when empty", () => {
        assert.deepEqual(buildPaginationMeta({ page: 1, limit: 20 }, 41), {
            page: 1,
            limit: 20,
            total_items: 41,
            total_pages: 3,
        });
        assert.deepEqual(buildPaginationMeta({ page: 1, limit: 20 }, 40).total_pages, 2);
        assert.deepEqual(buildPaginationMeta({ page: 1, limit: 20 }, 0).total_pages, 0);
    });

    void it("keeps the requested page in meta even when it is past the last page", () => {
        const result = paginate([], { page: 9, limit: 10 }, 15);
        assert.deepEqual(result, {
            items: [],
            pagination: { page: 9, limit: 10, total_items: 15, total_pages: 2 },
        });
    });
});

void describe("list query validators share the same page/limit rules", () => {
    for (const [name, schema] of LIST_QUERY_SCHEMAS) {
        void it(`${name} applies defaults page=1 & limit=${DEFAULT_PAGE_LIMIT}`, () => {
            const value = validate(schema, {}, { stripUnknown: true }) as {
                page: number;
                limit: number;
            };
            assert.equal(value.page, 1);
            assert.equal(value.limit, DEFAULT_PAGE_LIMIT);
        });

        void it(`${name} coerces numeric query strings`, () => {
            const value = validate(schema, { page: "2", limit: "50" }, { stripUnknown: true }) as {
                page: number;
                limit: number;
            };
            assert.equal(value.page, 2);
            assert.equal(value.limit, 50);
        });

        void it(`${name} rejects out-of-range or non-integer page/limit`, () => {
            const invalid = [
                { page: "0" },
                { page: String(MAX_PAGE + 1) },
                { page: "1.5" },
                { page: "abc" },
                { limit: "0" },
                { limit: String(MAX_PAGE_LIMIT + 1) },
                { limit: "-5" },
            ];
            for (const query of invalid) {
                assert.throws(
                    () => validate(schema, query, { stripUnknown: true }),
                    isValidationError,
                    `${name} should reject ${JSON.stringify(query)}`,
                );
            }
        });
    }
});

void describe("pagination over HTTP and in OpenAPI", () => {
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

    void it("returns 422 VALIDATION_ERROR for invalid page/limit before touching the database", async () => {
        const urls = [
            "/api/v1/events?limit=500",
            "/api/v1/events?page=0",
            "/api/v1/events/evt-1/registrations?limit=abc",
            "/api/v1/events/evt-1/attendances?page=-1",
            "/api/v1/events/evt-1/promo-drafts?limit=101",
        ];
        for (const url of urls) {
            const res = await fetch(`${baseUrl}${url}`, {
                headers: { Authorization: `Bearer ${adminToken}` },
            });
            const body = (await res.json()) as { error?: { code?: string } };
            assert.equal(res.status, 422, `GET ${url} should fail validation`);
            assert.equal(body.error?.code, ErrorCode.VALIDATION_ERROR);
        }
    });

    void it("documents page/limit and the { items, pagination } shape on every list endpoint", () => {
        const paths = openApiSpec.paths as Record<
            string,
            {
                get: {
                    parameters: Array<{ $ref?: string }>;
                    responses: Record<number, unknown>;
                };
            }
        >;
        const listPaths = [
            "/events",
            "/events/{eventId}/registrations",
            "/events/{eventId}/attendances",
            "/events/{eventId}/promo-drafts",
            "/feedbacks",
            "/events/{eventId}/feedbacks",
        ];

        for (const path of listPaths) {
            const refs = paths[path].get.parameters.map((p) => p.$ref);
            assert.ok(refs.includes("#/components/parameters/PageParam"), `${path} PageParam`);
            assert.ok(refs.includes("#/components/parameters/LimitParam"), `${path} LimitParam`);
        }

        const schemas = (openApiSpec.components as { schemas: Record<string, unknown> }).schemas;
        for (const path of listPaths.slice(0, 4)) {
            let data = (
                paths[path].get.responses[200] as {
                    content: {
                        "application/json": {
                            schema: {
                                properties: { data: { required?: string[]; $ref?: string } };
                            };
                        };
                    };
                }
            ).content["application/json"].schema.properties.data;
            if (data.$ref) {
                data = schemas[data.$ref.split("/").pop() as string] as typeof data;
            }
            assert.ok(data.required?.includes("items"), `${path} response has items`);
            assert.ok(data.required?.includes("pagination"), `${path} response has pagination`);
        }
    });
});

import assert from "node:assert/strict";
import http from "node:http";
import { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { parseAdminSeedConfig } from "../prisma/seed-admin";
import { ErrorCode, errors } from "../src/constants/errors";
import { hashPassword, verifyPassword } from "../src/lib/password";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-admin-auth-routes";

interface ApiErrorPayload {
    success: boolean;
    error?: {
        code?: string;
        message?: string;
    };
}

void describe("password hashing helper", () => {
    void it("hashes with unique salts and verifies valid vs invalid passwords", () => {
        const hashA = hashPassword("JavaraAdmin2026!");
        const hashB = hashPassword("JavaraAdmin2026!");

        assert.notEqual(hashA, hashB);
        assert.equal(verifyPassword("JavaraAdmin2026!", hashA), true);
        assert.equal(verifyPassword("JavaraAdmin2026!", hashB), true);
        assert.equal(verifyPassword("wrong-password", hashA), false);
        assert.equal(verifyPassword("JavaraAdmin2026!", "malformed-hash"), false);
    });
});

void describe("parseAdminSeedConfig", () => {
    void it("normalizes email and defaults name when ADMIN_NAME is omitted", () => {
        const cfg = parseAdminSeedConfig({
            ADMIN_EMAIL: "  Admin.Test@Javara.co.id ",
            ADMIN_PASSWORD: "SuperSecretPassword1",
        });

        assert.deepEqual(cfg, {
            email: "admin.test@javara.co.id",
            password: "SuperSecretPassword1",
            name: "Admin Javara",
        });
    });

    void it("rejects missing or invalid ADMIN_EMAIL and short ADMIN_PASSWORD", () => {
        assert.throws(() => parseAdminSeedConfig({ ADMIN_PASSWORD: "SuperSecretPassword1" }), {
            message: /ADMIN_EMAIL/,
        });
        assert.throws(
            () =>
                parseAdminSeedConfig({
                    ADMIN_EMAIL: "not-an-email",
                    ADMIN_PASSWORD: "SuperSecretPassword1",
                }),
            { message: /ADMIN_EMAIL/ },
        );
        assert.throws(
            () =>
                parseAdminSeedConfig({
                    ADMIN_EMAIL: "admin@javara.co.id",
                    ADMIN_PASSWORD: "short",
                }),
            { message: /ADMIN_PASSWORD/ },
        );
    });
});

void describe("login remember_me", () => {
    const DAY_SECONDS = 60 * 60 * 24;
    const password = "JavaraAdmin2026!";
    let server: http.Server;
    let loginUrl: string;
    let restorePrisma: () => void;
    let verifyAdminToken: typeof import("../src/services/auth.service").verifyAdminToken;

    before(async () => {
        const [{ createApp }, { prisma }, authService] = await Promise.all([
            import("../src/app"),
            import("../src/lib/prisma"),
            import("../src/services/auth.service"),
        ]);
        verifyAdminToken = authService.verifyAdminToken;

        const admin = {
            id: "00000000-0000-4000-8000-000000000001",
            email: "admin@javara.co.id",
            name: "Admin Javara",
            passwordHash: hashPassword(password),
            createdAt: new Date(),
        };
        // Model Prisma berupa Proxy sehingga mock.method tidak bisa dipakai; ganti delegate-nya langsung.
        const originalDelegate = prisma.admin;
        const setDelegate = (value: unknown) =>
            Object.defineProperty(prisma, "admin", { value, configurable: true });
        setDelegate({ findFirst: () => Promise.resolve(admin) });
        restorePrisma = () => setDelegate(originalDelegate);

        server = http.createServer(createApp());
        await new Promise<void>((resolve) => {
            server.listen(0, "127.0.0.1", () => resolve());
        });
        const address = server.address() as AddressInfo;
        loginUrl = `http://127.0.0.1:${address.port}/api/v1/auth/login`;
    });

    after(async () => {
        restorePrisma();
        await new Promise<void>((resolve, reject) => {
            server.close((err) => {
                if (err) reject(err);
                else resolve();
            });
        });
    });

    function login(extra: Record<string, unknown>) {
        return fetch(loginUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "admin@javara.co.id", password, ...extra }),
        });
    }

    const cases: Array<{ name: string; extra: Record<string, unknown>; ttl: number }> = [
        { name: "omitted", extra: {}, ttl: DAY_SECONDS },
        { name: "false", extra: { remember_me: false }, ttl: DAY_SECONDS },
        { name: "true", extra: { remember_me: true }, ttl: DAY_SECONDS * 7 },
    ];

    for (const { name, extra, ttl } of cases) {
        void it(`issues a token valid for ${ttl} seconds when remember_me is ${name}`, async () => {
            const response = await login(extra);
            assert.equal(response.status, 200);

            const { data } = (await response.json()) as {
                data: { access_token: string; expires_in: number };
            };
            const payload = verifyAdminToken(data.access_token);
            assert.equal(data.expires_in, ttl);
            assert.equal(payload.exp - payload.iat, ttl);
        });
    }

    void it("rejects a non-boolean remember_me with 422", async () => {
        const response = await login({ remember_me: "mungkin" });
        const payload = (await response.json()) as ApiErrorPayload;
        assert.equal(response.status, 422);
        assert.equal(payload.error?.code, ErrorCode.VALIDATION_ERROR);
    });
});

void describe("admin route protection with requireAdminAuth", () => {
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

    const protectedRoutes: Array<{ method: string; path: string; body?: unknown }> = [
        { method: "GET", path: "/api/v1/auth/me" },
        { method: "POST", path: "/api/v1/events", body: {} },
        { method: "PATCH", path: "/api/v1/events/evt-1", body: {} },
        { method: "DELETE", path: "/api/v1/events/evt-1" },
        { method: "GET", path: "/api/v1/events/evt-1/registrations" },
        { method: "GET", path: "/api/v1/events/evt-1/registrations/reg-1" },
        { method: "GET", path: "/api/v1/events/evt-1/attendances" },
        { method: "POST", path: "/api/v1/events/evt-1/attendances", body: {} },
        { method: "GET", path: "/api/v1/events/evt-1/attendances/reg-1" },
        { method: "PATCH", path: "/api/v1/events/evt-1/attendances/reg-1", body: {} },
    ];

    void it("rejects all admin endpoints with 401 UNAUTHORIZED when Authorization header is absent", async () => {
        for (const route of protectedRoutes) {
            const response = await fetch(`${baseUrl}${route.path}`, {
                method: route.method,
                headers: route.body ? { "Content-Type": "application/json" } : undefined,
                body: route.body ? JSON.stringify(route.body) : undefined,
            });
            const payload = (await response.json()) as ApiErrorPayload;

            assert.equal(response.status, 401, `${route.method} ${route.path} should return 401`);
            assert.equal(payload.success, false);
            assert.equal(payload.error?.code, ErrorCode.UNAUTHORIZED);
            assert.equal(payload.error?.message, errors.TOKEN_MISSING.message);
        }
    });

    void it("rejects admin endpoints with 401 UNAUTHORIZED when Bearer token is invalid", async () => {
        for (const route of protectedRoutes) {
            const response = await fetch(`${baseUrl}${route.path}`, {
                method: route.method,
                headers: {
                    Authorization: "Bearer invalid.jwt.token",
                    ...(route.body ? { "Content-Type": "application/json" } : {}),
                },
                body: route.body ? JSON.stringify(route.body) : undefined,
            });
            const payload = (await response.json()) as ApiErrorPayload;

            assert.equal(response.status, 401, `${route.method} ${route.path} should return 401`);
            assert.equal(payload.success, false);
            assert.equal(payload.error?.code, ErrorCode.UNAUTHORIZED);
            assert.equal(payload.error?.message, errors.INVALID_TOKEN.message);
        }
    });

    void it("allows valid Bearer token past requireAdminAuth into controller validation (422)", async () => {
        const validatedAdminRoutes: Array<{ method: string; path: string; body: unknown }> = [
            { method: "POST", path: "/api/v1/events", body: {} },
            { method: "PATCH", path: "/api/v1/events/evt-1", body: {} },
            { method: "POST", path: "/api/v1/events/evt-1/attendances", body: {} },
            { method: "PATCH", path: "/api/v1/events/evt-1/attendances/reg-1", body: {} },
        ];

        for (const route of validatedAdminRoutes) {
            const response = await fetch(`${baseUrl}${route.path}`, {
                method: route.method,
                headers: {
                    Authorization: `Bearer ${validToken}`,
                    "Content-Type": "application/json",
                },
                body: JSON.stringify(route.body),
            });
            const payload = (await response.json()) as ApiErrorPayload;

            assert.equal(
                response.status,
                422,
                `${route.method} ${route.path} with valid token should reach Joi validation (422)`,
            );
            assert.equal(payload.error?.code, ErrorCode.VALIDATION_ERROR);
        }
    });

    void it("keeps public endpoints accessible without Authorization header", async () => {
        const healthRes = await fetch(`${baseUrl}/api/v1/health`);
        assert.equal(healthRes.status, 200);

        const openApiRes = await fetch(`${baseUrl}/api/v1/docs/openapi.json`);
        assert.equal(openApiRes.status, 200);

        const regRes = await fetch(`${baseUrl}/api/v1/events/evt-1/registrations`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({}),
        });
        assert.equal(regRes.status, 422);
    });
});

import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { openApiSpec } from "../src/docs/openapi";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-telegram-registration";
process.env.TELEGRAM_BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME || "javara_events_a26_bot";

const baseRegistration = {
    id: "reg_001",
    eventId: "evt_001",
    userName: "Rina Kartika",
    userContact: "rina@example.com",
    remindedAt: null,
    feedbackRequestedAt: null,
    registeredAt: new Date("2026-12-06T10:00:00.000Z"),
};

void describe("serializeRegistration telegram_linked states", () => {
    void it("returns telegram_linked=false when opt-in pending (/start not yet run)", async () => {
        const { serializeRegistration } = await import("../src/services/registration.service");
        const serialized = serializeRegistration({
            ...baseRegistration,
            telegramOptIn: true,
            telegramLinkToken: "abc123token",
            telegramLink: null,
        });

        assert.equal(serialized.telegram_opt_in, true);
        assert.equal(serialized.telegram_linked, false);
    });

    void it("returns telegram_linked=true after /start clears telegram_link_token and creates TelegramLink", async () => {
        const { serializeRegistration } = await import("../src/services/registration.service");
        const serialized = serializeRegistration({
            ...baseRegistration,
            telegramOptIn: true,
            telegramLinkToken: null,
            telegramLink: { id: "tg_link_001" },
        });

        assert.equal(serialized.telegram_opt_in, true);
        assert.equal(serialized.telegram_linked, true);
    });

    void it("returns telegram_linked=false after /stop deletes TelegramLink (distinguished from linked state)", async () => {
        const { serializeRegistration } = await import("../src/services/registration.service");
        const serialized = serializeRegistration({
            ...baseRegistration,
            telegramOptIn: true,
            telegramLinkToken: null,
            telegramLink: null,
        });

        assert.equal(serialized.telegram_opt_in, true);
        assert.equal(serialized.telegram_linked, false);
    });

    void it("defaults telegram_linked=false when telegramLink relation is omitted (opt-out / newly created)", async () => {
        const { serializeRegistration } = await import("../src/services/registration.service");
        const serialized = serializeRegistration({
            ...baseRegistration,
            telegramOptIn: false,
            telegramLinkToken: null,
        });

        assert.equal(serialized.telegram_opt_in, false);
        assert.equal(serialized.telegram_linked, false);
    });

    void it("never exposes telegram_link_token or telegram_deep_link on list/detail responses", async () => {
        const { serializeRegistration } = await import("../src/services/registration.service");
        const serialized = serializeRegistration({
            ...baseRegistration,
            telegramOptIn: true,
            telegramLinkToken: "abc123token",
            telegramLink: null,
        });

        assert.equal("telegram_link_token" in serialized, false);
        assert.equal("telegram_deep_link" in serialized, false);
        assert.equal(JSON.stringify(serialized).includes("abc123token"), false);
    });
});

void describe("serializeCreatedRegistration (POST response to the registrant)", () => {
    void it("returns the link token and deep link when opt-in is enabled", async () => {
        const { serializeCreatedRegistration } =
            await import("../src/services/registration.service");
        const serialized = serializeCreatedRegistration({
            ...baseRegistration,
            telegramOptIn: true,
            telegramLinkToken: "abc123token",
        });

        assert.equal(serialized.telegram_link_token, "abc123token");
        assert.ok(serialized.telegram_deep_link?.endsWith("?start=abc123token"));
        assert.equal(serialized.telegram_linked, false);
    });

    void it("returns null token and deep link when opt-in is disabled", async () => {
        const { serializeCreatedRegistration } =
            await import("../src/services/registration.service");
        const serialized = serializeCreatedRegistration({
            ...baseRegistration,
            telegramOptIn: false,
            telegramLinkToken: null,
        });

        assert.equal(serialized.telegram_link_token, null);
        assert.equal(serialized.telegram_deep_link, null);
    });
});

void describe("verifyTelegramWebhookSecret", () => {
    const originalSecret = process.env.TELEGRAM_WEBHOOK_SECRET;

    afterEach(async () => {
        const { env } = await import("../src/config/env");
        env.telegramWebhookSecret = (originalSecret || "").trim();
    });

    void it("rejects every request with 503 when TELEGRAM_WEBHOOK_SECRET is not configured (fail-closed)", async () => {
        const [{ env }, { verifyTelegramWebhookSecret }, { errors }] = await Promise.all([
            import("../src/config/env"),
            import("../src/services/telegram.service"),
            import("../src/constants/errors"),
        ]);
        env.telegramWebhookSecret = "";

        for (const provided of [undefined, "", "anything"]) {
            assert.throws(() => verifyTelegramWebhookSecret(provided), {
                statusCode: errors.TELEGRAM_BOT_UNCONFIGURED.status,
                message: errors.TELEGRAM_BOT_UNCONFIGURED.message,
            });
        }
    });

    void it("rejects missing or wrong secret with 401 and accepts the exact secret", async () => {
        const [{ env }, { verifyTelegramWebhookSecret }, { errors }] = await Promise.all([
            import("../src/config/env"),
            import("../src/services/telegram.service"),
            import("../src/constants/errors"),
        ]);
        env.telegramWebhookSecret = "expected-secret";

        for (const provided of [undefined, "", "wrong-secret", "expected-secret-x"]) {
            assert.throws(() => verifyTelegramWebhookSecret(provided), {
                statusCode: errors.INVALID_WEBHOOK_SECRET.status,
            });
        }
        assert.doesNotThrow(() => verifyTelegramWebhookSecret("expected-secret"));
    });
});

void describe("OpenAPI registration schemas", () => {
    void it("documents telegram_linked on Registration without exposing the link token", () => {
        const components = openApiSpec.components as Record<string, Record<string, unknown>>;
        const registrationSchema = components.schemas.Registration as {
            properties: Record<string, { type?: string }>;
        };

        assert.equal(registrationSchema.properties.telegram_linked?.type, "boolean");
        assert.equal(registrationSchema.properties.telegram_link_token, undefined);
        assert.equal(registrationSchema.properties.telegram_deep_link, undefined);
    });

    void it("documents token and deep link only on RegistrationCreated", () => {
        const components = openApiSpec.components as Record<string, Record<string, unknown>>;
        const createdSchema = components.schemas.RegistrationCreated as {
            allOf: Array<{ properties?: Record<string, { type?: string }> }>;
        };
        const extra = createdSchema.allOf.find((part) => part.properties)?.properties ?? {};

        assert.equal(extra.telegram_link_token?.type, "string");
        assert.equal(extra.telegram_deep_link?.type, "string");
    });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openApiSpec } from "../src/docs/openapi";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-telegram-registration";
process.env.TELEGRAM_BOT_USERNAME = process.env.TELEGRAM_BOT_USERNAME || "javara_events_bot";

void describe("serializeRegistration telegram_linked states", () => {
    const baseRegistration = {
        id: "reg_001",
        eventId: "evt_001",
        userName: "Rina Kartika",
        userContact: "rina@example.com",
        remindedAt: null,
        feedbackRequestedAt: null,
        registeredAt: new Date("2026-12-06T10:00:00.000Z"),
    };

    void it("returns telegram_linked=false and deep link when opt-in pending (/start not yet run)", async () => {
        const { serializeRegistration } = await import("../src/services/registration.service");
        const serialized = serializeRegistration({
            ...baseRegistration,
            telegramOptIn: true,
            telegramLinkToken: "abc123token",
            telegramLink: null,
        });

        assert.equal(serialized.telegram_opt_in, true);
        assert.equal(serialized.telegram_link_token, "abc123token");
        assert.equal(serialized.telegram_linked, false);
        assert.ok(serialized.telegram_deep_link?.endsWith("?start=abc123token"));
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
        assert.equal(serialized.telegram_link_token, null);
        assert.equal(serialized.telegram_deep_link, null);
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
        assert.equal(serialized.telegram_link_token, null);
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
        assert.equal(serialized.telegram_deep_link, null);
    });

    void it("documents telegram_linked boolean in OpenAPI Registration schema", () => {
        const components = openApiSpec.components as Record<string, Record<string, unknown>>;
        const registrationSchema = components.schemas.Registration as {
            properties: Record<string, { type?: string }>;
        };

        assert.equal(registrationSchema.properties.telegram_linked?.type, "boolean");
        assert.equal(registrationSchema.properties.telegram_deep_link?.type, "string");
    });
});

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { EventStatus, LocationType } from "../src/constants/enums";
import { openApiSpec } from "../src/docs/openapi";

process.env.JWT_SECRET = process.env.JWT_SECRET || "test-jwt-secret-for-event-serializer";

void describe("serializeEvent and OpenAPI Event schema", () => {
    const baseEvent = {
        id: "evt_001",
        title: "Workshop Fermentasi Rempah Nusantara",
        theme: "workshop_tasting",
        description: null,
        scheduledAt: new Date("2026-12-12T09:00:00.000Z"),
        locationType: LocationType.javara_store_kemang,
        locationName: "Javara Store Kemang",
        collaborator: null,
        targetParticipants: 30,
        status: EventStatus.published,
        isSynthetic: false,
        createdAt: new Date("2026-12-01T08:00:00.000Z"),
        updatedAt: new Date("2026-12-02T08:00:00.000Z"),
    };

    void it("includes registrations_count from Prisma _count when present", async () => {
        const { serializeEvent } = await import("../src/services/event.service");
        const serialized = serializeEvent({
            ...baseEvent,
            _count: { registrations: 14 },
        });

        assert.equal(serialized.registrations_count, 14);
        assert.equal(serialized.target_participants, 30);
        assert.equal(serialized.description, null);
        assert.equal(serialized.collaborator, null);
        assert.equal(serialized.scheduled_at, "2026-12-12T09:00:00.000Z");
    });

    void it("defaults registrations_count to 0 when _count is omitted", async () => {
        const { serializeEvent } = await import("../src/services/event.service");
        const serialized = serializeEvent(baseEvent);

        assert.equal(serialized.registrations_count, 0);
    });

    void it("documents registrations_count as integer in OpenAPI Event schema", () => {
        const components = openApiSpec.components as Record<string, Record<string, unknown>>;
        const eventSchema = components.schemas.Event as {
            properties: Record<string, { type?: string; minimum?: number }>;
        };

        assert.equal(eventSchema.properties.registrations_count?.type, "integer");
        assert.equal(eventSchema.properties.registrations_count?.minimum, 0);
    });
});

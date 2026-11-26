/// <reference types="node" />
import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import {
    PrismaClient,
    LocationType,
    EventStatus,
    Sentiment,
} from "@prisma/client";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
    throw new Error("DATABASE_URL belum diatur di .env");
}

const pool = new Pool({ connectionString });
const adapter = new PrismaPg(pool);
const prisma = new PrismaClient({ adapter });
const SEED_DIR = path.join(process.cwd(), "prisma", "seed-data");

function parseCsvLine(line: string): string[] {
    const fields: string[] = [];
    let current = "";
    let inQuotes = false;

    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (inQuotes) {
            if (ch === '"') {
                if (line[i + 1] === '"') {
                    current += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                current += ch;
            }
        } else if (ch === '"') {
            inQuotes = true;
        } else if (ch === ",") {
            fields.push(current.trim());
            current = "";
        } else {
            current += ch;
        }
    }
    fields.push(current.trim());
    return fields;
}

function readCsv<T extends Record<string, string>>(fileName: string): T[] {
    const filePath = path.join(SEED_DIR, fileName);
    const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
    const lines = raw
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 0);

    if (lines.length === 0) return [];
    const headers = parseCsvLine(lines[0]);

    return lines.slice(1).map((line) => {
        const values = parseCsvLine(line);
        const row: Record<string, string> = {};
        headers.forEach((header, idx) => {
            row[header] = values[idx] ?? "";
        });
        return row as T;
    });
}

function mapLocationType(raw: string): LocationType {
    const normalized = raw.trim().toUpperCase();
    if (normalized === "JAVARA_STORE_KEMANG") {
        return LocationType.javara_store_kemang;
    }
    return LocationType.partner_location;
}

function mapEventStatus(raw: string): EventStatus {
    const normalized = raw.trim().toLowerCase();
    const validStatuses: EventStatus[] = [
        EventStatus.draft,
        EventStatus.published,
        EventStatus.ongoing,
        EventStatus.completed,
        EventStatus.cancelled,
    ];
    return validStatuses.includes(normalized as EventStatus)
        ? (normalized as EventStatus)
        : EventStatus.draft;
}

function mapSentiment(raw: string): Sentiment | null {
    const normalized = raw.trim().toUpperCase();
    if (normalized === "POSITIF" || normalized === "POSITIVE") {
        return Sentiment.positive;
    }
    if (normalized === "NEGATIF" || normalized === "NEGATIVE") {
        return Sentiment.negative;
    }
    return null;
}

function parseBoolean(raw: string): boolean {
    const normalized = raw.trim().toLowerCase();
    return normalized === "true" || normalized === "1" || normalized === "yes";
}

function parseOptionalDate(raw: string): Date | null {
    if (!raw || raw.trim().toLowerCase() === "nan" || raw.trim().toLowerCase() === "null") {
        return null;
    }
    const date = new Date(raw.trim());
    return Number.isNaN(date.getTime()) ? null : date;
}

function normalizeChatId(raw: string): string | null {
    if (!raw) return null;
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed || trimmed === "nan" || trimmed === "null") return null;
    const num = Number(trimmed);
    if (!Number.isNaN(num) && Number.isFinite(num)) {
        return String(Math.trunc(num));
    }
    return raw.trim();
}

async function main() {
    console.log("Mulai seeding data sintetis Javara Events (v1.2)...");

    // 1. Events
    const eventsRows = readCsv<{
        event_id: string;
        title: string;
        theme: string;
        schedule: string;
        location_type: string;
        location_detail: string;
        collaborator: string;
        target_participants: string;
        status: string;
        created_at: string;
    }>("events_clean.csv");

    for (const row of eventsRows) {
        const scheduledAt = parseOptionalDate(row.schedule) ?? new Date();
        const createdAt = parseOptionalDate(row.created_at) ?? new Date();
        const targetParticipants = Number.parseInt(row.target_participants, 10) || 0;

        await prisma.event.upsert({
            where: { id: row.event_id },
            update: {
                title: row.title,
                theme: row.theme,
                scheduledAt,
                locationType: mapLocationType(row.location_type),
                locationName: row.location_detail,
                collaborator: row.collaborator || null,
                targetParticipants,
                status: mapEventStatus(row.status),
                isSynthetic: true,
            },
            create: {
                id: row.event_id,
                title: row.title,
                theme: row.theme,
                scheduledAt,
                locationType: mapLocationType(row.location_type),
                locationName: row.location_detail,
                collaborator: row.collaborator || null,
                targetParticipants,
                status: mapEventStatus(row.status),
                isSynthetic: true,
                createdAt,
            },
        });
    }
    console.log(`Selesai seed events: ${eventsRows.length}`);

    // 2. Registrations & optional TelegramLinks
    const regRows = readCsv<{
        registration_id: string;
        event_id: string;
        user_name: string;
        user_contact: string;
        telegram_chat_id: string;
        registered_at: string;
    }>("registrations_clean.csv");

    for (const row of regRows) {
        const registeredAt = parseOptionalDate(row.registered_at) ?? new Date();
        const chatId = normalizeChatId(row.telegram_chat_id);

        await prisma.registration.upsert({
            where: { id: row.registration_id },
            update: {
                eventId: row.event_id,
                userName: row.user_name,
                userContact: row.user_contact,
                telegramOptIn: Boolean(chatId),
                registeredAt,
            },
            create: {
                id: row.registration_id,
                eventId: row.event_id,
                userName: row.user_name,
                userContact: row.user_contact,
                telegramOptIn: Boolean(chatId),
                registeredAt,
            },
        });

        if (chatId) {
            await prisma.telegramLink.upsert({
                where: { registrationId: row.registration_id },
                update: {
                    chatId,
                },
                create: {
                    registrationId: row.registration_id,
                    chatId,
                    awaitingFeedback: false,
                },
            });
        }
    }
    console.log(`Selesai seed registrations: ${regRows.length}`);

    // 3. Attendances
    const attRows = readCsv<{
        attendance_id: string;
        registration_id: string;
        event_id: string;
        is_attended: string;
        attended_at: string;
    }>("attendances_clean.csv");

    for (const row of attRows) {
        const isAttended = parseBoolean(row.is_attended);
        const attendedAt = parseOptionalDate(row.attended_at);

        await prisma.attendance.upsert({
            where: { id: row.attendance_id },
            update: {
                registrationId: row.registration_id,
                eventId: row.event_id,
                isAttended,
                attendedAt,
                markedBy: isAttended ? "seed-synthetic-v1" : null,
            },
            create: {
                id: row.attendance_id,
                registrationId: row.registration_id,
                eventId: row.event_id,
                isAttended,
                attendedAt,
                markedBy: isAttended ? "seed-synthetic-v1" : null,
            },
        });
    }
    console.log(`Selesai seed attendances: ${attRows.length}`);

    // 4. Feedbacks
    const fdbRows = readCsv<{
        feedback_id: string;
        registration_id: string;
        event_id: string;
        feedback_text: string;
        sentiment_label: string;
        submitted_at: string;
    }>("feedbacks_clean.csv");

    for (const row of fdbRows) {
        const sentiment = mapSentiment(row.sentiment_label);
        const submittedAt = parseOptionalDate(row.submitted_at) ?? new Date();

        await prisma.feedback.upsert({
            where: { id: row.feedback_id },
            update: {
                registrationId: row.registration_id,
                eventId: row.event_id,
                feedbackText: row.feedback_text,
                sentiment,
                submittedAt,
            },
            create: {
                id: row.feedback_id,
                registrationId: row.registration_id,
                eventId: row.event_id,
                feedbackText: row.feedback_text,
                sentiment,
                submittedAt,
            },
        });
    }
    console.log(`Selesai seed feedbacks: ${fdbRows.length}`);

    console.log("Seeding data sintetis Javara Events selesai!");
}

main()
    .catch((err) => {
        console.error("Gagal menjalankan seed:", err);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
        await pool.end();
    });
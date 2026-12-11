/// <reference types="node" />
import "dotenv/config";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import {
    BackfillSentimentOptions,
    MAX_SENTIMENT_BATCH_ITEMS,
    backfillFeedbackSentiments,
} from "../src/services/sentiment.service";

export function parseBackfillCliArgs(argv: string[]): BackfillSentimentOptions {
    const options: BackfillSentimentOptions = {
        force: false,
        dryRun: false,
        batchSize: MAX_SENTIMENT_BATCH_ITEMS,
    };

    for (const arg of argv) {
        if (arg === "--force") {
            options.force = true;
        } else if (arg === "--dry-run") {
            options.dryRun = true;
        } else if (arg === "--stop-on-error") {
            options.stopOnError = true;
        } else if (arg.startsWith("--event-id=")) {
            const eventId = arg.slice("--event-id=".length).trim();
            if (!eventId) {
                throw new Error("Nilai --event-id tidak boleh kosong");
            }
            options.eventId = eventId;
        } else if (arg.startsWith("--limit=")) {
            const parsed = Number.parseInt(arg.slice("--limit=".length), 10);
            if (!Number.isInteger(parsed) || parsed < 1) {
                throw new Error("Nilai --limit harus bilangan bulat positif");
            }
            options.limit = parsed;
        } else if (arg.startsWith("--batch-size=")) {
            const parsed = Number.parseInt(arg.slice("--batch-size=".length), 10);
            if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_SENTIMENT_BATCH_ITEMS) {
                throw new Error(
                    `Nilai --batch-size harus bilangan bulat antara 1 dan ${MAX_SENTIMENT_BATCH_ITEMS}`,
                );
            }
            options.batchSize = parsed;
        } else {
            throw new Error(`Argumen tidak dikenal: ${arg}`);
        }
    }

    return options;
}

async function runBackfillCli() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
        throw new Error("DATABASE_URL belum diatur di environment variables");
    }

    const options = parseBackfillCliArgs(process.argv.slice(2));
    const pool = new Pool({ connectionString });
    const adapter = new PrismaPg(pool);
    const prisma = new PrismaClient({ adapter });

    try {
        const summary = await backfillFeedbackSentiments(options, {
            findFeedbacks: ({ where, take }) =>
                prisma.feedback.findMany({
                    where,
                    select: {
                        id: true,
                        feedbackText: true,
                    },
                    orderBy: [{ submittedAt: "asc" }, { id: "asc" }],
                    ...(take !== undefined ? { take } : {}),
                }),
            updateFeedbackSentiment: async ({ id, sentiment, confidence }) => {
                await prisma.feedback.update({
                    where: { id },
                    data: { sentiment, confidence },
                });
            },
        });

        console.log("Ringkasan backfill sentimen feedback:", JSON.stringify(summary, null, 2));
        if (summary.failedBatches > 0 || summary.failedItemIds.length > 0) {
            process.exitCode = 1;
        }
    } finally {
        await prisma.$disconnect();
        await pool.end();
    }
}

async function main() {
    try {
        await runBackfillCli();
    } catch (err) {
        console.error("Gagal menjalankan backfill sentimen:", err);
        process.exitCode = 1;
    }
}

if (require.main === module) {
    void main();
}

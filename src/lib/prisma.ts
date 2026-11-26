import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { env } from "../config/env";

if (!env.databaseUrl) {
    throw new Error("DATABASE_URL belum diatur di .env");
}

const globalForPrisma = globalThis as unknown as {
    prisma?: PrismaClient;
    pgPool?: Pool;
};

const pool =
    globalForPrisma.pgPool ?? new Pool({ connectionString: env.databaseUrl });
const adapter = new PrismaPg(pool);

export const prisma =
    globalForPrisma.prisma ??
    new PrismaClient({
        adapter,
    });

if (env.nodeEnv !== "production") {
    globalForPrisma.pgPool = pool;
    globalForPrisma.prisma = prisma;
}
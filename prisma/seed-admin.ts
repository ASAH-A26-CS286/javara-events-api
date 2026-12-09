/// <reference types="node" />
import "dotenv/config";
import { Pool } from "pg";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { hashPassword } from "../src/lib/password";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD_LENGTH = 8;

export interface AdminSeedConfig {
    email: string;
    password: string;
    name: string;
}

export function parseAdminSeedConfig(envSource: NodeJS.ProcessEnv = process.env): AdminSeedConfig {
    const email = (envSource.ADMIN_EMAIL ?? "").trim().toLowerCase();
    const password = envSource.ADMIN_PASSWORD ?? "";
    const name = (envSource.ADMIN_NAME ?? "").trim() || "Admin Javara";

    if (!EMAIL_REGEX.test(email)) {
        throw new Error("ADMIN_EMAIL wajib diisi dengan format email yang valid");
    }

    if (password.trim().length < MIN_PASSWORD_LENGTH) {
        throw new Error(
            `ADMIN_PASSWORD wajib diisi minimal ${MIN_PASSWORD_LENGTH} karakter (tidak termasuk spasi di ujung)`,
        );
    }

    return { email, password, name };
}

async function seedAdmin() {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) {
        throw new Error("DATABASE_URL belum diatur di environment variables");
    }

    const config = parseAdminSeedConfig(process.env);
    const passwordHash = hashPassword(config.password);

    const pool = new Pool({ connectionString });
    const adapter = new PrismaPg(pool);
    const prisma = new PrismaClient({ adapter });

    try {
        const admin = await prisma.admin.upsert({
            where: { email: config.email },
            update: {
                name: config.name,
                passwordHash,
            },
            create: {
                email: config.email,
                name: config.name,
                passwordHash,
            },
            select: {
                id: true,
                email: true,
                name: true,
                createdAt: true,
                updatedAt: true,
            },
        });

        console.log(`Akun admin siap dipakai: ${admin.email} (${admin.name}, id=${admin.id})`);
    } finally {
        await prisma.$disconnect();
        await pool.end();
    }
}

async function run() {
    try {
        await seedAdmin();
    } catch (err) {
        console.error("Gagal menjalankan seed admin:", err);
        process.exitCode = 1;
    }
}

if (require.main === module) {
    void run();
}

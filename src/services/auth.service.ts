import crypto from "node:crypto";
import { env } from "../config/env";
import { prisma } from "../lib/prisma";

const TOKEN_TTL_SECONDS = 60 * 60 * 24; // 24 jam
const DEV_FALLBACK_JWT_SECRET = "javara-dev-jwt-secret-change-in-production";

export class AuthServiceError extends Error {
    statusCode: number;
    code: string;

    constructor(statusCode: number, code: string, message: string) {
        super(message);
        this.name = "AuthServiceError";
        this.statusCode = statusCode;
        this.code = code;
    }
}

export interface AdminTokenPayload {
    sub: string;
    email: string;
    name: string;
    role: "admin";
    iat: number;
    exp: number;
}

function getJwtSecret(): string {
    const configured = env.jwtSecret.trim();
    if (configured.length > 0) {
        return configured;
    }

    if (env.nodeEnv === "production") {
        throw new AuthServiceError(
            500,
            "JWT_SECRET_MISSING",
            "Konfigurasi JWT_SECRET belum diatur pada lingkungan produksi",
        );
    }

    return DEV_FALLBACK_JWT_SECRET;
}

function toBase64Url(input: string | Buffer): string {
    return Buffer.from(input)
        .toString("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");
}

function fromBase64Url(input: string): string {
    const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
    const padLength = (4 - (normalized.length % 4)) % 4;
    return Buffer.from(normalized + "=".repeat(padLength), "base64").toString("utf8");
}

export function hashPassword(plainPassword: string): string {
    const salt = crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync(plainPassword, salt, 64).toString("hex");
    return `${salt}:${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
    if (!storedHash) return false;

    const parts = storedHash.split(":");
    if (parts.length === 2 && parts[0].length > 0 && parts[1].length > 0) {
        const [salt, originalHex] = parts;
        const derivedBuf = crypto.scryptSync(plainPassword, salt, 64);
        const originalBuf = Buffer.from(originalHex, "hex");
        if (derivedBuf.length !== originalBuf.length) return false;
        return crypto.timingSafeEqual(derivedBuf, originalBuf);
    }

    const inputBuf = Buffer.from(plainPassword, "utf8");
    const storedBuf = Buffer.from(storedHash, "utf8");
    if (inputBuf.length !== storedBuf.length) return false;
    return crypto.timingSafeEqual(inputBuf, storedBuf);
}

export function signAdminToken(admin: { id: string; email: string; name: string }): {
    token: string;
    expiresIn: number;
} {
    const secret = getJwtSecret();
    const now = Math.floor(Date.now() / 1000);

    const headerSegment = toBase64Url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
    const payload: AdminTokenPayload = {
        sub: admin.id,
        email: admin.email,
        name: admin.name,
        role: "admin",
        iat: now,
        exp: now + TOKEN_TTL_SECONDS,
    };
    const payloadSegment = toBase64Url(JSON.stringify(payload));
    const signingInput = `${headerSegment}.${payloadSegment}`;

    const signature = crypto.createHmac("sha256", secret).update(signingInput).digest();

    return {
        token: `${signingInput}.${toBase64Url(signature)}`,
        expiresIn: TOKEN_TTL_SECONDS,
    };
}

export function verifyAdminToken(token: string): AdminTokenPayload {
    const secret = getJwtSecret();
    const segments = token.split(".");
    if (segments.length !== 3) {
        throw new AuthServiceError(401, "INVALID_TOKEN", "Format token autentikasi tidak valid");
    }

    const [headerSegment, payloadSegment, sigSegment] = segments;
    const signingInput = `${headerSegment}.${payloadSegment}`;
    const expectedSig = crypto.createHmac("sha256", secret).update(signingInput).digest();

    let providedSig: Buffer;
    try {
        const normalized = sigSegment.replace(/-/g, "+").replace(/_/g, "/");
        const padLength = (4 - (normalized.length % 4)) % 4;
        providedSig = Buffer.from(normalized + "=".repeat(padLength), "base64");
    } catch {
        throw new AuthServiceError(401, "INVALID_TOKEN", "Signature token tidak valid");
    }

    if (
        expectedSig.length !== providedSig.length ||
        !crypto.timingSafeEqual(expectedSig, providedSig)
    ) {
        throw new AuthServiceError(401, "INVALID_TOKEN", "Token autentikasi tidak valid");
    }

    let parsedPayload: AdminTokenPayload;
    try {
        parsedPayload = JSON.parse(fromBase64Url(payloadSegment)) as AdminTokenPayload;
    } catch {
        throw new AuthServiceError(401, "INVALID_TOKEN", "Payload token tidak dapat dibaca");
    }

    const now = Math.floor(Date.now() / 1000);
    if (!parsedPayload.sub || !parsedPayload.exp || parsedPayload.exp <= now) {
        throw new AuthServiceError(401, "TOKEN_EXPIRED", "Token autentikasi sudah kedaluwarsa");
    }

    return parsedPayload;
}

export async function loginAdmin(emailInput: string, passwordInput: string) {
    const normalizedEmail = emailInput.trim().toLowerCase();

    const admin = await prisma.admin.findFirst({
        where: {
            email: {
                equals: normalizedEmail,
                mode: "insensitive",
            },
        },
        select: {
            id: true,
            email: true,
            name: true,
            passwordHash: true,
            createdAt: true,
        },
    });

    if (!admin || !verifyPassword(passwordInput, admin.passwordHash)) {
        throw new AuthServiceError(
            401,
            "INVALID_CREDENTIALS",
            "Email atau password admin tidak valid",
        );
    }

    const { token, expiresIn } = signAdminToken({
        id: admin.id,
        email: admin.email,
        name: admin.name,
    });

    return {
        access_token: token,
        token_type: "Bearer",
        expires_in: expiresIn,
        admin: {
            id: admin.id,
            email: admin.email,
            name: admin.name,
            created_at: admin.createdAt,
        },
    };
}

export async function getAdminProfile(adminId: string) {
    const admin = await prisma.admin.findUnique({
        where: { id: adminId },
        select: {
            id: true,
            email: true,
            name: true,
            createdAt: true,
            updatedAt: true,
        },
    });

    if (!admin) {
        throw new AuthServiceError(404, "ADMIN_NOT_FOUND", "Akun admin tidak ditemukan");
    }

    return {
        id: admin.id,
        email: admin.email,
        name: admin.name,
        created_at: admin.createdAt,
        updated_at: admin.updatedAt,
    };
}

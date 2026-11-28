import crypto from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { env } from "../config/env";

function meta() {
    return { timestamp: new Date().toISOString() };
}

function extractInternalApiKey(req: Request): string | null {
    const directHeader = req.headers["x-api-key"] ?? req.headers["x-internal-api-key"];
    if (typeof directHeader === "string" && directHeader.trim().length > 0) {
        return directHeader.trim();
    }

    const authHeader = req.headers.authorization;
    if (typeof authHeader === "string" && authHeader.startsWith("Bearer ")) {
        const bearerToken = authHeader.slice("Bearer ".length).trim();
        if (bearerToken.length > 0) {
            return bearerToken;
        }
    }

    return null;
}

function isKeyMatch(providedKey: string, expectedKey: string): boolean {
    const providedBuf = Buffer.from(providedKey, "utf8");
    const expectedBuf = Buffer.from(expectedKey, "utf8");
    if (providedBuf.length !== expectedBuf.length) {
        return false;
    }
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
}

export function requireInternalApiKey(req: Request, res: Response, next: NextFunction) {
    const expectedKey = env.aiInternalApiKey.trim();
    if (!expectedKey) {
        return res.status(503).json({
            success: false,
            error: {
                code: "INTERNAL_API_KEY_NOT_CONFIGURED",
                message: "Konfigurasi AI_INTERNAL_API_KEY belum diatur pada server",
            },
            meta: meta(),
        });
    }

    const providedKey = extractInternalApiKey(req);
    if (!providedKey) {
        return res.status(401).json({
            success: false,
            error: {
                code: "INTERNAL_API_KEY_MISSING",
                message: "API key internal wajib disertakan pada header x-api-key",
            },
            meta: meta(),
        });
    }

    if (!isKeyMatch(providedKey, expectedKey)) {
        return res.status(403).json({
            success: false,
            error: {
                code: "INVALID_INTERNAL_API_KEY",
                message: "API key internal tidak valid",
            },
            meta: meta(),
        });
    }

    return next();
}

export function getAiServiceHeaders(): Record<string, string> {
    const headers: Record<string, string> = {
        "Content-Type": "application/json",
    };

    const key = env.aiInternalApiKey.trim();
    if (key.length > 0) {
        headers["x-api-key"] = key;
    }

    return headers;
}

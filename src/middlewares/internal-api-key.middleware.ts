import crypto from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import { AppError, errors } from "../constants/errors";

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

export function requireInternalApiKey(req: Request, _res: Response, next: NextFunction) {
    const expectedKey = env.aiInternalApiKey.trim();
    if (!expectedKey) {
        return next(new AppError(errors.INTERNAL_API_KEY_NOT_CONFIGURED));
    }

    const providedKey = extractInternalApiKey(req);
    if (!providedKey) {
        return next(new AppError(errors.INTERNAL_API_KEY_MISSING));
    }

    if (!isKeyMatch(providedKey, expectedKey)) {
        return next(new AppError(errors.INVALID_INTERNAL_API_KEY));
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

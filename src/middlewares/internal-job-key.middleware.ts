import crypto from "node:crypto";
import { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import { AppError, errors } from "../constants/errors";

export function verifyInternalJobKey(
    providedKey: string | undefined,
    expectedKey: string = env.internalJobKey,
): void {
    const expected = expectedKey.trim();
    if (!expected) {
        throw new AppError(errors.INTERNAL_JOB_KEY_NOT_CONFIGURED);
    }

    const provided = providedKey?.trim() ?? "";
    if (!provided) {
        throw new AppError(errors.INTERNAL_JOB_KEY_MISSING);
    }

    const expectedBuf = Buffer.from(expected, "utf8");
    const providedBuf = Buffer.from(provided, "utf8");
    if (expectedBuf.length !== providedBuf.length) {
        throw new AppError(errors.INVALID_INTERNAL_JOB_KEY);
    }

    if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
        throw new AppError(errors.INVALID_INTERNAL_JOB_KEY);
    }
}

export function requireInternalJobKey(req: Request, _res: Response, next: NextFunction) {
    try {
        const headerVal = req.header("x-internal-job-key");
        verifyInternalJobKey(headerVal);
        return next();
    } catch (err) {
        return next(err);
    }
}

import { Response } from "express";
import { AppError } from "../constants/errors";

export function meta() {
    return { timestamp: new Date().toISOString() };
}

export function sendSuccess<T>(res: Response, status: number, message: string, data: T) {
    return res.status(status).json({
        success: true,
        message,
        data,
        meta: meta(),
    });
}

export function sendError(res: Response, err: AppError) {
    return res.status(err.statusCode).json({
        success: false,
        error: {
            code: err.code,
            message: err.message,
            ...(err.details ? { details: err.details } : {}),
        },
        meta: meta(),
    });
}

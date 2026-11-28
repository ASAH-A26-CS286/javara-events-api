import { NextFunction, Request, Response } from "express";
import { AppError, errors } from "../constants/errors";
import { sendError } from "../lib/response";

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction) {
    next(new AppError(errors.ROUTE_NOT_FOUND));
}

function isJsonSyntaxError(err: unknown): boolean {
    return err instanceof SyntaxError && (err as { type?: string }).type === "entity.parse.failed";
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction) {
    if (err instanceof AppError) {
        return sendError(res, err);
    }

    if (isJsonSyntaxError(err)) {
        return sendError(res, new AppError(errors.INVALID_JSON));
    }

    console.error("Unhandled error:", err);
    return sendError(res, new AppError(errors.INTERNAL_SERVER_ERROR));
}

import { NextFunction, Request, Response } from "express";
import { AppError, errors } from "../constants/errors";
import { AdminTokenPayload, verifyAdminToken } from "../services/auth.service";

declare global {
    namespace Express {
        interface Request {
            admin?: AdminTokenPayload;
        }
    }
}

export function requireAdminAuth(req: Request, _res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return next(new AppError(errors.TOKEN_MISSING));
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
        return next(new AppError(errors.TOKEN_MISSING));
    }

    try {
        req.admin = verifyAdminToken(token);
        return next();
    } catch (err) {
        if (err instanceof AppError) {
            return next(err);
        }
        return next(new AppError(errors.INVALID_TOKEN));
    }
}

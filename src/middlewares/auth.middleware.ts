import { NextFunction, Request, Response } from "express";
import { AdminTokenPayload, AuthServiceError, verifyAdminToken } from "../services/auth.service";

declare global {
    namespace Express {
        interface Request {
            admin?: AdminTokenPayload;
        }
    }
}

function meta() {
    return { timestamp: new Date().toISOString() };
}

export function requireAdminAuth(req: Request, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
            success: false,
            error: {
                code: "UNAUTHORIZED",
                message: "Token autentikasi wajib disertakan pada header Authorization (Bearer)",
            },
            meta: meta(),
        });
    }

    const token = authHeader.slice("Bearer ".length).trim();
    if (!token) {
        return res.status(401).json({
            success: false,
            error: {
                code: "UNAUTHORIZED",
                message: "Token autentikasi kosong",
            },
            meta: meta(),
        });
    }

    try {
        req.admin = verifyAdminToken(token);
        return next();
    } catch (err) {
        if (err instanceof AuthServiceError) {
            return res.status(err.statusCode).json({
                success: false,
                error: {
                    code: err.code,
                    message: err.message,
                },
                meta: meta(),
            });
        }

        return res.status(401).json({
            success: false,
            error: {
                code: "INVALID_TOKEN",
                message: "Token autentikasi tidak valid",
            },
            meta: meta(),
        });
    }
}

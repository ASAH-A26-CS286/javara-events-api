import { Request, Response } from "express";
import Joi from "joi";
import { loginSchema } from "../validators/auth.validator";
import { AuthServiceError, getAdminProfile, loginAdmin } from "../services/auth.service";

function meta() {
    return { timestamp: new Date().toISOString() };
}

function sendValidationError(res: Response, error: Joi.ValidationError) {
    return res.status(422).json({
        success: false,
        error: {
            code: "VALIDATION_ERROR",
            message: "Data input tidak valid",
            details: error.details.map((d) => ({
                field: d.path.join(".") || "body",
                reason: d.message,
            })),
        },
        meta: meta(),
    });
}

function handleError(res: Response, err: unknown) {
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

    console.error("Unhandled auth controller error:", err);
    return res.status(500).json({
        success: false,
        error: {
            code: "INTERNAL_SERVER_ERROR",
            message: "Terjadi kesalahan internal pada server",
        },
        meta: meta(),
    });
}

export async function handleAdminLogin(req: Request, res: Response) {
    const bodyCheck = loginSchema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (bodyCheck.error) return sendValidationError(res, bodyCheck.error);

    try {
        const session = await loginAdmin(bodyCheck.value.email, bodyCheck.value.password);
        return res.status(200).json({
            success: true,
            message: "Login admin berhasil",
            data: session,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleGetCurrentAdmin(req: Request, res: Response) {
    const adminId = req.admin?.sub;
    if (!adminId) {
        return res.status(401).json({
            success: false,
            error: {
                code: "UNAUTHORIZED",
                message: "Sesi admin tidak ditemukan",
            },
            meta: meta(),
        });
    }

    try {
        const profile = await getAdminProfile(adminId);
        return res.status(200).json({
            success: true,
            message: "Profil admin berhasil diambil",
            data: profile,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

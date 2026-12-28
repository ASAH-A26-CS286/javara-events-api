import { Request, Response } from "express";
import { AppError, errors } from "../constants/errors";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";
import { getAdminProfile, loginAdmin } from "../services/auth.service";
import { loginSchema } from "../validators/auth.validator";

export async function handleAdminLogin(req: Request, res: Response) {
    const body = validate(loginSchema, req.body, { stripUnknown: true });
    const session = await loginAdmin(body.email, body.password, body.remember_me);
    return sendSuccess(res, 200, "Login admin berhasil", session);
}

export async function handleGetCurrentAdmin(req: Request, res: Response) {
    const adminId = req.admin?.sub;
    if (!adminId) {
        throw new AppError(errors.UNAUTHORIZED);
    }

    const profile = await getAdminProfile(adminId);
    return sendSuccess(res, 200, "Profil admin berhasil diambil", profile);
}

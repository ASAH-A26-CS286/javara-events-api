import { Request, Response } from "express";
import Joi from "joi";
import {
    createRegistrationSchema,
    listRegistrationsQuerySchema,
    registrationDetailParamSchema,
    registrationEventParamSchema,
} from "../validators/registration.validator";
import {
    createRegistration,
    getRegistrationById,
    listRegistrationsByEvent,
    RegistrationServiceError,
} from "../services/registration.service";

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
    if (err instanceof RegistrationServiceError) {
        return res.status(err.statusCode).json({
            success: false,
            error: {
                code: err.code,
                message: err.message,
            },
            meta: meta(),
        });
    }

    console.error("Unhandled registration controller error:", err);
    return res.status(500).json({
        success: false,
        error: {
            code: "INTERNAL_SERVER_ERROR",
            message: "Terjadi kesalahan internal pada server",
        },
        meta: meta(),
    });
}

export async function handleCreateRegistration(req: Request, res: Response) {
    const paramCheck = registrationEventParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (paramCheck.error) return sendValidationError(res, paramCheck.error);

    const bodyCheck = createRegistrationSchema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (bodyCheck.error) return sendValidationError(res, bodyCheck.error);

    try {
        const registration = await createRegistration(paramCheck.value.eventId, bodyCheck.value);
        return res.status(201).json({
            success: true,
            message: "Pendaftaran peserta berhasil",
            data: registration,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleListRegistrations(req: Request, res: Response) {
    const paramCheck = registrationEventParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (paramCheck.error) return sendValidationError(res, paramCheck.error);

    const queryCheck = listRegistrationsQuerySchema.validate(req.query, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (queryCheck.error) return sendValidationError(res, queryCheck.error);

    try {
        const registrations = await listRegistrationsByEvent(
            paramCheck.value.eventId,
            queryCheck.value,
        );
        return res.status(200).json({
            success: true,
            message: "Daftar pendaftaran berhasil diambil",
            data: registrations,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleGetRegistrationById(req: Request, res: Response) {
    const paramCheck = registrationDetailParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (paramCheck.error) return sendValidationError(res, paramCheck.error);

    try {
        const registration = await getRegistrationById(
            paramCheck.value.eventId,
            paramCheck.value.registrationId,
        );
        return res.status(200).json({
            success: true,
            message: "Detail pendaftaran berhasil diambil",
            data: registration,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

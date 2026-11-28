import { Request, Response } from "express";
import Joi from "joi";
import {
    attendanceDetailParamSchema,
    attendanceEventParamSchema,
    listAttendancesQuerySchema,
    recordAttendanceSchema,
    updateAttendanceSchema,
} from "../validators/attendance.validator";
import {
    AttendanceServiceError,
    getAttendanceByRegistrationId,
    listAttendancesByEvent,
    recordAttendance,
    updateAttendanceByRegistration,
} from "../services/attendance.service";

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
    if (err instanceof AttendanceServiceError) {
        return res.status(err.statusCode).json({
            success: false,
            error: {
                code: err.code,
                message: err.message,
            },
            meta: meta(),
        });
    }

    console.error("Unhandled attendance controller error:", err);
    return res.status(500).json({
        success: false,
        error: {
            code: "INTERNAL_SERVER_ERROR",
            message: "Terjadi kesalahan internal pada server",
        },
        meta: meta(),
    });
}

export async function handleRecordAttendance(req: Request, res: Response) {
    const paramCheck = attendanceEventParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (paramCheck.error) return sendValidationError(res, paramCheck.error);

    const bodyCheck = recordAttendanceSchema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (bodyCheck.error) return sendValidationError(res, bodyCheck.error);

    try {
        const attendance = await recordAttendance(paramCheck.value.eventId, bodyCheck.value);
        return res.status(200).json({
            success: true,
            message: "Status kehadiran peserta berhasil disimpan",
            data: attendance,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleUpdateAttendance(req: Request, res: Response) {
    const paramCheck = attendanceDetailParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (paramCheck.error) return sendValidationError(res, paramCheck.error);

    const bodyCheck = updateAttendanceSchema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (bodyCheck.error) return sendValidationError(res, bodyCheck.error);

    try {
        const attendance = await updateAttendanceByRegistration(
            paramCheck.value.eventId,
            paramCheck.value.registrationId,
            bodyCheck.value,
        );
        return res.status(200).json({
            success: true,
            message: "Status kehadiran peserta berhasil diperbarui",
            data: attendance,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleListAttendances(req: Request, res: Response) {
    const paramCheck = attendanceEventParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (paramCheck.error) return sendValidationError(res, paramCheck.error);

    const queryCheck = listAttendancesQuerySchema.validate(req.query, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (queryCheck.error) return sendValidationError(res, queryCheck.error);

    try {
        const attendances = await listAttendancesByEvent(
            paramCheck.value.eventId,
            queryCheck.value,
        );
        return res.status(200).json({
            success: true,
            message: "Daftar kehadiran peserta berhasil diambil",
            data: attendances,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleGetAttendanceByRegistrationId(req: Request, res: Response) {
    const paramCheck = attendanceDetailParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (paramCheck.error) return sendValidationError(res, paramCheck.error);

    try {
        const attendance = await getAttendanceByRegistrationId(
            paramCheck.value.eventId,
            paramCheck.value.registrationId,
        );
        return res.status(200).json({
            success: true,
            message: "Detail kehadiran peserta berhasil diambil",
            data: attendance,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

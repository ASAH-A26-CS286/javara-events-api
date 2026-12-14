import Joi from "joi";
import { paginationQueryKeys } from "../lib/pagination";

export const attendanceEventParamSchema = Joi.object({
    eventId: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "eventId wajib diisi",
        "any.required": "eventId wajib diisi",
    }),
});

export const attendanceDetailParamSchema = Joi.object({
    eventId: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "eventId wajib diisi",
        "any.required": "eventId wajib diisi",
    }),
    registrationId: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "registrationId wajib diisi",
        "any.required": "registrationId wajib diisi",
    }),
});

export const recordAttendanceSchema = Joi.object({
    registration_id: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "registration_id wajib diisi",
        "any.required": "registration_id wajib diisi",
    }),
    is_attended: Joi.boolean().default(true).messages({
        "boolean.base": "is_attended harus berupa boolean (true/false)",
    }),
    marked_by: Joi.string().trim().max(100).allow(null, "").optional().messages({
        "string.max": "marked_by maksimal 100 karakter",
    }),
});

export const updateAttendanceSchema = Joi.object({
    is_attended: Joi.boolean().required().messages({
        "boolean.base": "is_attended harus berupa boolean (true/false)",
        "any.required": "is_attended wajib diisi",
    }),
    marked_by: Joi.string().trim().max(100).allow(null, "").optional().messages({
        "string.max": "marked_by maksimal 100 karakter",
    }),
});

export const listAttendancesQuerySchema = Joi.object({
    is_attended: Joi.boolean().optional().messages({
        "boolean.base": "is_attended harus berupa boolean (true/false)",
    }),
    search: Joi.string().trim().max(100).allow("").optional().messages({
        "string.max": "search maksimal 100 karakter",
    }),
    ...paginationQueryKeys,
});

import Joi from "joi";
import { paginationQueryKeys } from "../lib/pagination";

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^\+?\d{9,15}$/;

export const registrationEventParamSchema = Joi.object({
    eventId: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "eventId wajib diisi",
        "any.required": "eventId wajib diisi",
    }),
});

export const registrationDetailParamSchema = Joi.object({
    eventId: Joi.string().trim().min(1).max(100).required(),
    registrationId: Joi.string().trim().min(1).max(100).required(),
});

export const createRegistrationSchema = Joi.object({
    user_name: Joi.string().trim().min(2).max(120).required().messages({
        "string.empty": "Nama peserta wajib diisi",
        "string.min": "Nama peserta minimal 2 karakter",
        "string.max": "Nama peserta maksimal 120 karakter",
        "any.required": "Nama peserta wajib diisi",
    }),
    user_contact: Joi.string()
        .trim()
        .min(5)
        .max(150)
        .required()
        .custom((value: string, helpers) => {
            const compactPhone = value.replace(/[\s\-()]/g, "");
            if (EMAIL_REGEX.test(value) || PHONE_REGEX.test(compactPhone)) {
                return value;
            }
            return helpers.error("string.contactInvalid");
        })
        .messages({
            "string.empty": "Kontak peserta (email atau nomor HP) wajib diisi",
            "any.required": "Kontak peserta (email atau nomor HP) wajib diisi",
            "string.contactInvalid":
                "Kontak peserta harus berupa alamat email atau nomor telepon yang valid",
        }),
    telegram_opt_in: Joi.boolean().default(false),
}).required();

export const listRegistrationsQuerySchema = Joi.object({
    search: Joi.string().trim().max(100).allow("").optional(),
    telegram_opt_in: Joi.boolean().optional(),
    is_attended: Joi.boolean().optional().messages({
        "boolean.base": "is_attended harus berupa boolean (true/false)",
    }),
    ...paginationQueryKeys,
});

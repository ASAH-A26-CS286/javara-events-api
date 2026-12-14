import Joi from "joi";
import { IMAGE_RATIOS } from "../constants/enums";
import { PaginationQuery, paginationQueryKeys } from "../lib/pagination";

export const promoEventParamSchema = Joi.object({
    eventId: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "eventId wajib diisi",
        "any.required": "eventId wajib diisi",
    }),
});

export const promoDraftParamSchema = Joi.object({
    draftId: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "draftId wajib diisi",
        "any.required": "draftId wajib diisi",
    }),
});

export const listPromoDraftsQuerySchema = Joi.object<PaginationQuery>({
    ...paginationQueryKeys,
});

export const updatePromoDraftCaptionSchema = Joi.object({
    caption: Joi.string().trim().min(1).max(2200).required().messages({
        "string.empty": "Caption promosi tidak boleh kosong",
        "string.min": "Caption promosi tidak boleh kosong",
        "string.max": "Caption promosi maksimal 2.200 karakter",
        "any.required": "Caption promosi wajib diisi",
    }),
}).required();

export const downloadPromoImageQuerySchema = Joi.object({
    ratio: Joi.string()
        .valid(...IMAGE_RATIOS)
        .required()
        .messages({
            "any.only": "Parameter ratio harus bernilai '4:5' atau '9:16'",
            "any.required": "Parameter query ratio ('4:5' atau '9:16') wajib diisi",
        }),
});

export const retryPromoImageSchema = Joi.object({
    ratios: Joi.array()
        .items(Joi.string().valid(...IMAGE_RATIOS))
        .min(1)
        .max(2)
        .unique()
        .optional()
        .messages({
            "array.min": "Minimal 1 rasio harus dipilih jika field ratios dikirim",
            "array.unique": "Daftar ratios tidak boleh duplikat",
            "any.only": "Rasio gambar hanya boleh '4:5' atau '9:16'",
        }),
}).optional();

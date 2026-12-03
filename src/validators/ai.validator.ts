import Joi from "joi";

const IMAGE_RATIOS = ["4:5", "9:16"] as const;

export const generateCaptionSchema = Joi.object({
    event_id: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "event_id wajib diisi",
        "any.required": "event_id wajib diisi",
    }),
    is_regenerate: Joi.boolean().default(false),
    attempt: Joi.number().integer().min(1).default(1).messages({
        "number.base": "attempt harus berupa angka bulat",
        "number.integer": "attempt harus berupa angka bulat",
        "number.min": "attempt minimal 1",
    }),
    registration_url: Joi.string()
        .trim()
        .uri({ scheme: ["http", "https"] })
        .max(500)
        .allow("", null)
        .optional()
        .messages({
            "string.uri": "registration_url harus berupa URL http/https yang valid",
            "string.max": "registration_url maksimal 500 karakter",
        }),
});

export const generateImageSchema = Joi.object({
    event_id: Joi.string().trim().min(1).max(100).required().messages({
        "string.empty": "event_id wajib diisi",
        "any.required": "event_id wajib diisi",
    }),
    ratios: Joi.array()
        .items(Joi.string().valid(...IMAGE_RATIOS))
        .unique()
        .min(1)
        .max(2)
        .default(["4:5", "9:16"])
        .messages({
            "array.base": "ratios harus berupa array",
            "array.min": "ratios minimal berisi 1 rasio (4:5 atau 9:16)",
            "array.max": "ratios maksimal berisi 2 rasio (4:5 dan 9:16)",
            "array.unique": "ratios tidak boleh duplikat",
            "any.only": "rasio gambar harus '4:5' atau '9:16'",
        }),
    is_regenerate: Joi.boolean().default(false),
});

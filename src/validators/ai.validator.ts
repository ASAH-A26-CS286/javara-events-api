import Joi from "joi";

export const generateCaptionSchema = Joi.object({
    event_id: Joi.string().trim().max(100).optional(),
    topic: Joi.string().trim().min(2).max(300).required().messages({
        "string.empty": "Topik atau judul event wajib diisi",
        "string.min": "Topik minimal 2 karakter",
        "any.required": "Topik atau judul event wajib diisi",
    }),
    tone: Joi.string().trim().max(80).optional(),
    platform: Joi.string().trim().max(80).optional(),
    language: Joi.string().trim().max(20).default("id"),
    extra_context: Joi.string().trim().max(1000).allow("", null).optional(),
});

export const generateImageSchema = Joi.object({
    event_id: Joi.string().trim().max(100).optional(),
    prompt: Joi.string().trim().min(3).max(1000).required().messages({
        "string.empty": "Prompt gambar wajib diisi",
        "string.min": "Prompt gambar minimal 3 karakter",
        "any.required": "Prompt gambar wajib diisi",
    }),
    style: Joi.string().trim().max(100).optional(),
    aspect_ratio: Joi.string().trim().max(30).optional(),
    negative_prompt: Joi.string().trim().max(500).allow("", null).optional(),
});

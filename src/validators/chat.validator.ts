import Joi from "joi";

export const MAX_CHAT_MESSAGE_LENGTH = 500;

export const webChatSchema = Joi.object({
    message: Joi.string()
        .trim()
        .min(1)
        .max(MAX_CHAT_MESSAGE_LENGTH)
        .required()
        .messages({
            "string.base": "Pesan harus berupa teks",
            "string.empty": "Pesan wajib diisi",
            "string.min": "Pesan wajib diisi",
            "string.max": `Pesan maksimal ${MAX_CHAT_MESSAGE_LENGTH} karakter`,
            "any.required": "Pesan wajib diisi",
        }),
    session_id: Joi.string()
        .trim()
        .guid({ version: ["uuidv4"] })
        .required()
        .messages({
            "string.base": "session_id harus berupa teks",
            "string.empty": "session_id wajib diisi",
            "string.guid": "session_id harus berupa UUID v4 yang valid",
            "any.required": "session_id wajib diisi",
        }),
    event_id: Joi.string().trim().min(1).max(100).allow(null, "").optional().messages({
        "string.base": "event_id harus berupa teks",
        "string.max": "event_id maksimal 100 karakter",
    }),
});

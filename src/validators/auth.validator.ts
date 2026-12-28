import Joi from "joi";

export const loginSchema = Joi.object({
    email: Joi.string().trim().email().required().messages({
        "string.email": "Format email tidak valid",
        "string.empty": "Email wajib diisi",
        "any.required": "Email wajib diisi",
    }),
    password: Joi.string().min(1).required().messages({
        "string.empty": "Password wajib diisi",
        "any.required": "Password wajib diisi",
    }),
    remember_me: Joi.boolean().default(false).messages({
        "boolean.base": "remember_me harus berupa boolean",
    }),
});

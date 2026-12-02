import Joi from "joi";

const telegramUserSchema = Joi.object({
    id: Joi.number().required(),
    username: Joi.string().allow(null, "").optional(),
    first_name: Joi.string().allow(null, "").optional(),
    last_name: Joi.string().allow(null, "").optional(),
}).unknown(true);

const telegramChatSchema = Joi.object({
    id: Joi.number().required(),
    type: Joi.string().optional(),
    username: Joi.string().allow(null, "").optional(),
}).unknown(true);

const telegramMessageSchema = Joi.object({
    message_id: Joi.number().optional(),
    from: telegramUserSchema.optional(),
    chat: telegramChatSchema.required(),
    text: Joi.string().allow("").optional(),
    date: Joi.number().optional(),
}).unknown(true);

export const telegramWebhookUpdateSchema = Joi.object({
    update_id: Joi.number().required(),
    message: telegramMessageSchema.optional(),
    edited_message: telegramMessageSchema.optional(),
})
    .unknown(true)
    .required();

import { Request, Response } from "express";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";
import { processTelegramWebhook, verifyTelegramWebhookSecret } from "../services/telegram.service";
import { telegramWebhookUpdateSchema } from "../validators/telegram.validator";

export async function handleTelegramWebhook(req: Request, res: Response) {
    const secretHeader = req.header("x-telegram-bot-api-secret-token");
    verifyTelegramWebhookSecret(secretHeader);

    const payload = validate(telegramWebhookUpdateSchema, req.body, { stripUnknown: true });
    const result = await processTelegramWebhook(payload);

    return sendSuccess(res, 200, "Webhook Telegram diproses", result);
}

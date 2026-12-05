import { Request, Response } from "express";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";
import { sendWebChat } from "../services/chat.service";
import { webChatSchema } from "../validators/chat.validator";

export async function handleWebChat(req: Request, res: Response) {
    const body = validate(webChatSchema, req.body, { stripUnknown: true });
    const { requestId, data } = await sendWebChat(body);
    res.setHeader("X-Request-Id", requestId);
    return sendSuccess(res, 200, "Balasan chatbot berhasil dibuat", data);
}

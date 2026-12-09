import { Request, Response } from "express";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";
import { generateCaption, generateImage } from "../services/ai.service";
import { generateCaptionSchema, generateImageSchema } from "../validators/ai.validator";

export async function handleGenerateCaption(req: Request, res: Response) {
    const body = validate(generateCaptionSchema, req.body, { stripUnknown: true });
    const { requestId, data } = await generateCaption(body);
    res.setHeader("X-Request-Id", requestId);
    return sendSuccess(res, 200, "Caption berhasil digenerate melalui AI service", data);
}

export async function handleGenerateImage(req: Request, res: Response) {
    const body = validate(generateImageSchema, req.body, { stripUnknown: true });
    const { requestId, data } = await generateImage(body);
    res.setHeader("X-Request-Id", requestId);
    return sendSuccess(res, 200, "Gambar berhasil digenerate melalui AI service", data);
}

import { Request, Response } from "express";
import Joi from "joi";
import { generateCaptionSchema, generateImageSchema } from "../validators/ai.validator";
import { AiServiceError, generateCaption, generateImage } from "../services/ai.service";

function meta() {
    return { timestamp: new Date().toISOString() };
}

function sendValidationError(res: Response, error: Joi.ValidationError) {
    return res.status(422).json({
        success: false,
        error: {
            code: "VALIDATION_ERROR",
            message: "Data input tidak valid",
            details: error.details.map((d) => ({
                field: d.path.join(".") || "body",
                reason: d.message,
            })),
        },
        meta: meta(),
    });
}

function handleError(res: Response, err: unknown) {
    if (err instanceof AiServiceError) {
        return res.status(err.statusCode).json({
            success: false,
            error: {
                code: err.code,
                message: err.message,
                ...(err.details !== undefined ? { details: err.details } : {}),
            },
            meta: meta(),
        });
    }

    console.error("Unhandled AI controller error:", err);
    return res.status(500).json({
        success: false,
        error: {
            code: "INTERNAL_SERVER_ERROR",
            message: "Terjadi kesalahan internal pada server",
        },
        meta: meta(),
    });
}

export async function handleGenerateCaption(req: Request, res: Response) {
    const bodyCheck = generateCaptionSchema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (bodyCheck.error) return sendValidationError(res, bodyCheck.error);

    try {
        const data = await generateCaption(bodyCheck.value);
        return res.status(200).json({
            success: true,
            message: "Caption berhasil digenerate melalui AI service",
            data,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleGenerateImage(req: Request, res: Response) {
    const bodyCheck = generateImageSchema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (bodyCheck.error) return sendValidationError(res, bodyCheck.error);

    try {
        const data = await generateImage(bodyCheck.value);
        return res.status(200).json({
            success: true,
            message: "Gambar berhasil digenerate melalui AI service",
            data,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

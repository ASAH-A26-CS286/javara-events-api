import { Request, Response } from "express";
import { PromoImageRatio } from "../lib/storage";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";
import {
    generatePromoDraftForEvent,
    getPromoDraftDownloadUrl,
    listPromoDraftsByEvent,
    retryPromoDraftImages,
    updatePromoDraftCaption,
} from "../services/promo-draft.service";
import {
    downloadPromoImageQuerySchema,
    listPromoDraftsQuerySchema,
    promoDraftParamSchema,
    promoEventParamSchema,
    retryPromoImageSchema,
    updatePromoDraftCaptionSchema,
} from "../validators/promo-draft.validator";

export async function handleGeneratePromoDraft(req: Request, res: Response) {
    const { eventId } = validate(promoEventParamSchema, req.params);
    const adminId = req.admin?.sub ?? null;
    const draft = await generatePromoDraftForEvent(eventId, adminId);
    return sendSuccess(res, 201, "Draft promosi berhasil dibuat", draft);
}

export async function handleListPromoDrafts(req: Request, res: Response) {
    const { eventId } = validate(promoEventParamSchema, req.params);
    const query = validate(listPromoDraftsQuerySchema, req.query, { stripUnknown: true });
    const drafts = await listPromoDraftsByEvent(eventId, query);
    return sendSuccess(res, 200, "Riwayat draft promosi berhasil diambil", drafts);
}

export async function handleUpdatePromoDraftCaption(req: Request, res: Response) {
    const { draftId } = validate(promoDraftParamSchema, req.params);
    const body = validate(updatePromoDraftCaptionSchema, req.body, { stripUnknown: true }) as {
        caption: string;
    };
    const draft = await updatePromoDraftCaption(draftId, body.caption);
    return sendSuccess(res, 200, "Caption draft promosi berhasil diperbarui", draft);
}

export async function handleDownloadPromoDraftImage(req: Request, res: Response) {
    const { draftId } = validate(promoDraftParamSchema, req.params);
    const query = validate(downloadPromoImageQuerySchema, req.query, { stripUnknown: true }) as {
        ratio: PromoImageRatio;
    };
    const result = await getPromoDraftDownloadUrl(draftId, query.ratio);
    return sendSuccess(res, 200, "Signed URL gambar promosi berhasil dibuat", result);
}

export async function handleRetryPromoDraftImages(req: Request, res: Response) {
    const { draftId } = validate(promoDraftParamSchema, req.params);
    const body = validate(retryPromoImageSchema, req.body ?? {}, { stripUnknown: true }) as
        { ratios?: PromoImageRatio[] } | undefined;
    const draft = await retryPromoDraftImages(draftId, body?.ratios);
    return sendSuccess(res, 200, "Percobaan ulang gambar promosi berhasil diproses", draft);
}

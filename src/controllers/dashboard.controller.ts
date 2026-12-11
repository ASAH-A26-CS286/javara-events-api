import { Request, Response } from "express";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";
import { getDashboardSummary, listFeedbacks } from "../services/dashboard.service";
import {
    dashboardSummaryQuerySchema,
    listEventFeedbacksQuerySchema,
    listFeedbacksQuerySchema,
} from "../validators/dashboard.validator";
import { eventIdParamSchema } from "../validators/event.validator";

export async function handleGetDashboardSummary(req: Request, res: Response) {
    const query = validate(dashboardSummaryQuerySchema, req.query, { stripUnknown: true });
    const summary = await getDashboardSummary(query);
    return sendSuccess(res, 200, "Ringkasan performa event berhasil diambil", summary);
}

export async function handleListFeedbacks(req: Request, res: Response) {
    const query = validate(listFeedbacksQuerySchema, req.query, { stripUnknown: true });
    const result = await listFeedbacks(query);
    return sendSuccess(res, 200, "Daftar feedback berhasil diambil", result);
}

export async function handleListEventFeedbacks(req: Request, res: Response) {
    const { eventId } = validate(eventIdParamSchema, req.params);
    const query = validate(listEventFeedbacksQuerySchema, req.query, { stripUnknown: true });
    const result = await listFeedbacks(
        {
            ...query,
            event_id: eventId,
        },
        { requireEventExists: true },
    );
    return sendSuccess(res, 200, "Daftar feedback berhasil diambil", result);
}

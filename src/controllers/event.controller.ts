import { Request, Response } from "express";
import Joi from "joi";
import {
    createEventSchema,
    eventIdParamSchema,
    listEventsQuerySchema,
    updateEventSchema,
} from "../validators/event.validator";
import {
    createEvent,
    deleteEvent,
    EventServiceError,
    getEventById,
    listEvents,
    updateEvent,
} from "../services/event.service";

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
    if (err instanceof EventServiceError) {
        return res.status(err.statusCode).json({
            success: false,
            error: {
                code: err.code,
                message: err.message,
            },
            meta: meta(),
        });
    }

    console.error("Unhandled event controller error:", err);
    return res.status(500).json({
        success: false,
        error: {
            code: "INTERNAL_SERVER_ERROR",
            message: "Terjadi kesalahan internal pada server",
        },
        meta: meta(),
    });
}

export async function handleListEvents(req: Request, res: Response) {
    const { error, value } = listEventsQuerySchema.validate(req.query, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (error) return sendValidationError(res, error);

    try {
        const events = await listEvents(value);
        return res.status(200).json({
            success: true,
            message: "Daftar event berhasil diambil",
            data: events,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleGetEventById(req: Request, res: Response) {
    const { error, value } = eventIdParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (error) return sendValidationError(res, error);

    try {
        const event = await getEventById(value.eventId);
        return res.status(200).json({
            success: true,
            message: "Detail event berhasil diambil",
            data: event,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleCreateEvent(req: Request, res: Response) {
    const { error, value } = createEventSchema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (error) return sendValidationError(res, error);

    try {
        const event = await createEvent(value);
        return res.status(201).json({
            success: true,
            message: "Event berhasil dibuat",
            data: event,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleUpdateEvent(req: Request, res: Response) {
    const paramCheck = eventIdParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (paramCheck.error) return sendValidationError(res, paramCheck.error);

    const bodyCheck = updateEventSchema.validate(req.body, {
        abortEarly: false,
        stripUnknown: true,
    });
    if (bodyCheck.error) return sendValidationError(res, bodyCheck.error);

    try {
        const event = await updateEvent(paramCheck.value.eventId, bodyCheck.value);
        return res.status(200).json({
            success: true,
            message: "Event berhasil diperbarui",
            data: event,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

export async function handleDeleteEvent(req: Request, res: Response) {
    const { error, value } = eventIdParamSchema.validate(req.params, {
        abortEarly: false,
    });
    if (error) return sendValidationError(res, error);

    try {
        const result = await deleteEvent(value.eventId);
        return res.status(200).json({
            success: true,
            message: "Event berhasil dihapus",
            data: result,
            meta: meta(),
        });
    } catch (err) {
        return handleError(res, err);
    }
}

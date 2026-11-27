import { Request, Response } from "express";
import {
    createEventSchema,
    eventIdParamSchema,
    listEventsQuerySchema,
    updateEventSchema,
} from "../validators/event.validator";
import {
    createEvent,
    deleteEvent,
    getEventById,
    listEvents,
    updateEvent,
} from "../services/event.service";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";

export async function handleListEvents(req: Request, res: Response) {
    const query = validate(listEventsQuerySchema, req.query, { stripUnknown: true });
    const events = await listEvents(query);
    return sendSuccess(res, 200, "Daftar event berhasil diambil", events);
}

export async function handleGetEventById(req: Request, res: Response) {
    const { eventId } = validate(eventIdParamSchema, req.params);
    const event = await getEventById(eventId);
    return sendSuccess(res, 200, "Detail event berhasil diambil", event);
}

export async function handleCreateEvent(req: Request, res: Response) {
    const body = validate(createEventSchema, req.body, { stripUnknown: true });
    const event = await createEvent(body);
    return sendSuccess(res, 201, "Event berhasil dibuat", event);
}

export async function handleUpdateEvent(req: Request, res: Response) {
    const { eventId } = validate(eventIdParamSchema, req.params);
    const body = validate(updateEventSchema, req.body, { stripUnknown: true });
    const event = await updateEvent(eventId, body);
    return sendSuccess(res, 200, "Event berhasil diperbarui", event);
}

export async function handleDeleteEvent(req: Request, res: Response) {
    const { eventId } = validate(eventIdParamSchema, req.params);
    const result = await deleteEvent(eventId);
    return sendSuccess(res, 200, "Event berhasil dihapus", result);
}

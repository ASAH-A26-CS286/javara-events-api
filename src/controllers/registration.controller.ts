import { Request, Response } from "express";
import {
    createRegistrationSchema,
    listRegistrationsQuerySchema,
    registrationDetailParamSchema,
    registrationEventParamSchema,
} from "../validators/registration.validator";
import {
    createRegistration,
    getRegistrationById,
    listRegistrationsByEvent,
} from "../services/registration.service";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";

export async function handleCreateRegistration(req: Request, res: Response) {
    const { eventId } = validate(registrationEventParamSchema, req.params);
    const body = validate(createRegistrationSchema, req.body, { stripUnknown: true });
    const registration = await createRegistration(eventId, body);
    return sendSuccess(res, 201, "Pendaftaran peserta berhasil", registration);
}

export async function handleListRegistrations(req: Request, res: Response) {
    const { eventId } = validate(registrationEventParamSchema, req.params);
    const query = validate(listRegistrationsQuerySchema, req.query, {
        stripUnknown: true,
    });
    const registrations = await listRegistrationsByEvent(eventId, query);
    return sendSuccess(res, 200, "Daftar pendaftaran berhasil diambil", registrations);
}

export async function handleGetRegistrationById(req: Request, res: Response) {
    const { eventId, registrationId } = validate(registrationDetailParamSchema, req.params);
    const registration = await getRegistrationById(eventId, registrationId);
    return sendSuccess(res, 200, "Detail pendaftaran berhasil diambil", registration);
}

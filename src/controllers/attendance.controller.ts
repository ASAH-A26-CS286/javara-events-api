import { Request, Response } from "express";
import {
    attendanceDetailParamSchema,
    attendanceEventParamSchema,
    listAttendancesQuerySchema,
    recordAttendanceSchema,
    updateAttendanceSchema,
} from "../validators/attendance.validator";
import {
    getAttendanceByRegistrationId,
    listAttendancesByEvent,
    recordAttendance,
    updateAttendanceByRegistration,
} from "../services/attendance.service";
import { sendSuccess } from "../lib/response";
import { validate } from "../lib/validate";

export async function handleRecordAttendance(req: Request, res: Response) {
    const { eventId } = validate(attendanceEventParamSchema, req.params);
    const body = validate(recordAttendanceSchema, req.body, { stripUnknown: true });
    const markedBy = body.marked_by === undefined ? (req.admin?.name ?? null) : body.marked_by;
    const attendance = await recordAttendance(eventId, { ...body, marked_by: markedBy });
    return sendSuccess(res, 200, "Status kehadiran peserta berhasil disimpan", attendance);
}

export async function handleUpdateAttendance(req: Request, res: Response) {
    const { eventId, registrationId } = validate(attendanceDetailParamSchema, req.params);
    const body = validate(updateAttendanceSchema, req.body, { stripUnknown: true });
    const markedBy = body.marked_by === undefined ? (req.admin?.name ?? null) : body.marked_by;
    const attendance = await updateAttendanceByRegistration(eventId, registrationId, {
        ...body,
        marked_by: markedBy,
    });
    return sendSuccess(res, 200, "Status kehadiran peserta berhasil diperbarui", attendance);
}

export async function handleListAttendances(req: Request, res: Response) {
    const { eventId } = validate(attendanceEventParamSchema, req.params);
    const query = validate(listAttendancesQuerySchema, req.query, { stripUnknown: true });
    const attendances = await listAttendancesByEvent(eventId, query);
    return sendSuccess(res, 200, "Daftar kehadiran peserta berhasil diambil", attendances);
}

export async function handleGetAttendanceByRegistrationId(req: Request, res: Response) {
    const { eventId, registrationId } = validate(attendanceDetailParamSchema, req.params);
    const attendance = await getAttendanceByRegistrationId(eventId, registrationId);
    return sendSuccess(res, 200, "Detail kehadiran peserta berhasil diambil", attendance);
}

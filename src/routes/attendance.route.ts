import { Router } from "express";
import {
    handleGetAttendanceByRegistrationId,
    handleListAttendances,
    handleRecordAttendance,
    handleUpdateAttendance,
} from "../controllers/attendance.controller";

const router = Router({ mergeParams: true });

router.get("/", handleListAttendances);
router.get("/:registrationId", handleGetAttendanceByRegistrationId);
router.post("/", handleRecordAttendance);
router.patch("/:registrationId", handleUpdateAttendance);

export default router;

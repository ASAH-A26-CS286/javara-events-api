import { Router } from "express";
import {
    handleGetAttendanceByRegistrationId,
    handleListAttendances,
    handleRecordAttendance,
    handleUpdateAttendance,
} from "../controllers/attendance.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";

const router = Router({ mergeParams: true });

router.use(requireAdminAuth);

router.get("/", handleListAttendances);
router.get("/:registrationId", handleGetAttendanceByRegistrationId);
router.post("/", handleRecordAttendance);
router.patch("/:registrationId", handleUpdateAttendance);

export default router;

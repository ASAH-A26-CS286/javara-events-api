import { Router } from "express";
import {
    handleCreateEvent,
    handleDeleteEvent,
    handleGetEventById,
    handleListEvents,
    handleUpdateEvent,
} from "../controllers/event.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";
import attendanceRouter from "./attendance.route";
import { eventFeedbackRouter } from "./feedback.route";
import { eventPromoDraftRouter } from "./promo-draft.route";
import registrationRouter from "./registration.route";

const router = Router();

router.get("/", handleListEvents);
router.get("/:eventId", handleGetEventById);
router.post("/", requireAdminAuth, handleCreateEvent);
router.patch("/:eventId", requireAdminAuth, handleUpdateEvent);
router.delete("/:eventId", requireAdminAuth, handleDeleteEvent);

router.use("/:eventId/registrations", registrationRouter);
router.use("/:eventId/attendances", attendanceRouter);
router.use("/:eventId/feedbacks", eventFeedbackRouter);
router.use("/:eventId/promo-drafts", eventPromoDraftRouter);

export default router;

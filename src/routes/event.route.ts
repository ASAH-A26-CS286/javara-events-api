import { Router } from "express";
import {
    handleCreateEvent,
    handleDeleteEvent,
    handleGetEventById,
    handleListEvents,
    handleUpdateEvent,
} from "../controllers/event.controller";

const router = Router();

router.get("/", handleListEvents);
router.get("/:eventId", handleGetEventById);
router.post("/", handleCreateEvent);
router.patch("/:eventId", handleUpdateEvent);
router.delete("/:eventId", handleDeleteEvent);

export default router;

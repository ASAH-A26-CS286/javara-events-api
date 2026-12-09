import { Router } from "express";
import {
    handleCreateRegistration,
    handleGetRegistrationById,
    handleListRegistrations,
} from "../controllers/registration.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";

const router = Router({ mergeParams: true });

router.get("/", requireAdminAuth, handleListRegistrations);
router.get("/:registrationId", requireAdminAuth, handleGetRegistrationById);
router.post("/", handleCreateRegistration);

export default router;

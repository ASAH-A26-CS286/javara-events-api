import { Router } from "express";
import {
    handleCreateRegistration,
    handleGetRegistrationById,
    handleListRegistrations,
} from "../controllers/registration.controller";

const router = Router({ mergeParams: true });

router.get("/", handleListRegistrations);
router.get("/:registrationId", handleGetRegistrationById);
router.post("/", handleCreateRegistration);

export default router;

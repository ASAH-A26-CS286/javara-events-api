import { Router } from "express";
import { handleAdminLogin, handleGetCurrentAdmin } from "../controllers/auth.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";

const router = Router();

router.post("/login", handleAdminLogin);
router.get("/me", requireAdminAuth, handleGetCurrentAdmin);

export default router;

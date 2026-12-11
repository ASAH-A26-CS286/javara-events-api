import { Router } from "express";
import { handleGetDashboardSummary } from "../controllers/dashboard.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";

const router = Router();

router.use(requireAdminAuth);

router.get("/summary", handleGetDashboardSummary);

export default router;

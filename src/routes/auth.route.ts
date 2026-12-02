import { Router } from "express";
import rateLimit from "express-rate-limit";
import { handleAdminLogin, handleGetCurrentAdmin } from "../controllers/auth.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";

const router = Router();

const loginRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 menit
    max: 10, // maksimal 10 percobaan per IP dalam window
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: {
            code: "TOO_MANY_REQUESTS",
            message: "Terlalu banyak percobaan login. Silakan coba lagi beberapa saat lagi.",
        },
        meta: {
            timestamp: new Date().toISOString(),
        },
    },
});

router.post("/login", loginRateLimiter, handleAdminLogin);
router.get("/me", requireAdminAuth, handleGetCurrentAdmin);

export default router;

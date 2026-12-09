import { Request, Router } from "express";
import rateLimit from "express-rate-limit";
import { AppError, errors } from "../constants/errors";
import { handleGenerateCaption, handleGenerateImage } from "../controllers/ai.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";

export const AI_GENERATE_RATE_LIMIT_WINDOW_MS = 60 * 1000;
export const AI_GENERATE_RATE_LIMIT_MAX = 10;

const aiGenerateRateLimiter = rateLimit({
    windowMs: AI_GENERATE_RATE_LIMIT_WINDOW_MS,
    limit: AI_GENERATE_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => `admin:${req.admin?.sub ?? "unknown"}`,
    validate: { xForwardedForHeader: false },
    handler: (_req, _res, next) => next(new AppError(errors.RATE_LIMIT_EXCEEDED)),
});

const router = Router();

router.use(requireAdminAuth, aiGenerateRateLimiter);

router.post("/generate-caption", handleGenerateCaption);
router.post("/generate-image", handleGenerateImage);

export default router;

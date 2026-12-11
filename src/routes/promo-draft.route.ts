import { Request, Router } from "express";
import rateLimit from "express-rate-limit";
import { AppError, errors } from "../constants/errors";
import {
    handleDownloadPromoDraftImage,
    handleGeneratePromoDraft,
    handleListPromoDrafts,
    handleRetryPromoDraftImages,
    handleUpdatePromoDraftCaption,
} from "../controllers/promo-draft.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";

export const PROMO_GENERATE_RATE_LIMIT_WINDOW_MS = 60 * 1000;
export const PROMO_GENERATE_RATE_LIMIT_MAX = 10;

const promoGenerateRateLimiter = rateLimit({
    windowMs: PROMO_GENERATE_RATE_LIMIT_WINDOW_MS,
    limit: PROMO_GENERATE_RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request) => `promo-admin:${req.admin?.sub ?? "unknown"}`,
    validate: { xForwardedForHeader: false },
    handler: (_req, _res, next) => next(new AppError(errors.RATE_LIMIT_EXCEEDED)),
});

export const eventPromoDraftRouter = Router({ mergeParams: true });
eventPromoDraftRouter.use(requireAdminAuth);
eventPromoDraftRouter.get("/", handleListPromoDrafts);
eventPromoDraftRouter.post("/generate", promoGenerateRateLimiter, handleGeneratePromoDraft);

export const promoDraftRouter = Router();
promoDraftRouter.use(requireAdminAuth);
promoDraftRouter.patch("/:draftId", handleUpdatePromoDraftCaption);
promoDraftRouter.get("/:draftId/download", handleDownloadPromoDraftImage);
promoDraftRouter.post(
    "/:draftId/retry-image",
    promoGenerateRateLimiter,
    handleRetryPromoDraftImages,
);

export default promoDraftRouter;

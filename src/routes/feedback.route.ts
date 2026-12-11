import { Router } from "express";
import { handleListEventFeedbacks, handleListFeedbacks } from "../controllers/dashboard.controller";
import { requireAdminAuth } from "../middlewares/auth.middleware";

const feedbackRouter = Router();

feedbackRouter.use(requireAdminAuth);
feedbackRouter.get("/", handleListFeedbacks);

export const eventFeedbackRouter = Router({ mergeParams: true });

eventFeedbackRouter.use(requireAdminAuth);
eventFeedbackRouter.get("/", handleListEventFeedbacks);

export default feedbackRouter;

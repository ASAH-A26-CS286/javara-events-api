import { Router } from "express";
import { handleFeedbackH1Job, handleReminderH1Job } from "../controllers/internal-jobs.controller";
import { requireInternalJobKey } from "../middlewares/internal-job-key.middleware";

const router = Router();

router.use(requireInternalJobKey);

router.post("/reminder-h1", handleReminderH1Job);
router.post("/feedback-h1", handleFeedbackH1Job);

export default router;

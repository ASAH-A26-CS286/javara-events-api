import { Router } from "express";
import { handleGenerateCaption, handleGenerateImage } from "../controllers/ai.controller";

const router = Router();

router.post("/generate-caption", handleGenerateCaption);
router.post("/generate-image", handleGenerateImage);

export default router;

import { Router } from "express";
import { handleWebChat } from "../controllers/chat.controller";
import { chatRateLimiter } from "../middlewares/chat-rate-limit.middleware";

const router = Router();

router.post("/", chatRateLimiter, handleWebChat);

export default router;

import express from "express";
import cors from "cors";
import aiRouter from "./routes/ai.route";
import authRouter from "./routes/auth.route";
import dashboardRouter from "./routes/dashboard.route";
import docsRouter from "./routes/docs.route";
import feedbackRouter from "./routes/feedback.route";
import healthRouter from "./routes/health.route";
import eventRouter from "./routes/event.route";
import chatRouter from "./routes/chat.route";
import internalJobsRouter from "./routes/internal-jobs.route";
import promoDraftRouter from "./routes/promo-draft.route";
import telegramRouter from "./routes/telegram.route";
import { errorHandler, notFoundHandler } from "./middlewares/error.middleware";

export function createApp() {
    const app = express();

    app.set("trust proxy", 1);
    app.use(cors());
    app.use(express.json());

    app.use("/api/v1/ai", aiRouter);
    app.use("/api/v1/auth", authRouter);
    app.use("/api/v1/dashboard", dashboardRouter);
    app.use("/api/v1/docs", docsRouter);
    app.use("/api/v1/feedbacks", feedbackRouter);
    app.use("/api/v1/health", healthRouter);
    app.use("/api/v1/events", eventRouter);
    app.use("/api/v1/promo-drafts", promoDraftRouter);
    app.use("/api/v1/chat", chatRouter);
    app.use("/api/v1/telegram", telegramRouter);
    app.use("/api/v1/internal/jobs", internalJobsRouter);

    app.use(notFoundHandler);
    app.use(errorHandler);

    return app;
}

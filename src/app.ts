import express from "express";
import cors from "cors";
import healthRouter from "./routes/health.route";
import eventRouter from "./routes/event.route";

export function createApp() {
    const app = express();

    app.use(cors());
    app.use(express.json());

    app.use("/api/v1/health", healthRouter);
    app.use("/api/v1/events", eventRouter);

    return app;
}

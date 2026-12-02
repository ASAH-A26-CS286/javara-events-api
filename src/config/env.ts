import dotenv from "dotenv";

dotenv.config();

export const env = {
    port: Number(process.env.PORT) || 3000,
    nodeEnv: process.env.NODE_ENV || "development",
    databaseUrl: process.env.DATABASE_URL || "",
    aiServiceUrl: process.env.AI_SERVICE_URL || "http://localhost:8000",
    aiInternalApiKey: process.env.AI_INTERNAL_API_KEY || "",
    jwtSecret: process.env.JWT_SECRET || "",
    telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || "").trim(),
    telegramBotUsername: (process.env.TELEGRAM_BOT_USERNAME || "").trim().replace(/^@/, ""),
    telegramWebhookSecret: (process.env.TELEGRAM_WEBHOOK_SECRET || "").trim(),
};

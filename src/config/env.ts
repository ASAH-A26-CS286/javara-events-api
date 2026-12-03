import dotenv from "dotenv";

dotenv.config();

export const env = {
    port: Number(process.env.PORT) || 3000,
    nodeEnv: process.env.NODE_ENV || "development",
    databaseUrl: process.env.DATABASE_URL || "",
    aiServiceUrl: process.env.AI_SERVICE_URL || "http://localhost:8000",
    aiInternalApiKey: process.env.AI_INTERNAL_API_KEY || "",
    jwtSecret: process.env.JWT_SECRET || "",
    webBaseUrl: (process.env.WEB_BASE_URL || "https://asah-a26-cs286.web.app")
        .trim()
        .replace(/\/+$/, ""),
};

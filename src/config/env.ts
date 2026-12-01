import dotenv from "dotenv";
import Joi from "joi";

dotenv.config();

const NODE_ENVS = ["development", "test", "production"] as const;

const str = () => Joi.string().trim().empty("");

const isProduction = (then: Joi.Schema, otherwise: Joi.Schema) =>
    ({ is: "production", then, otherwise }) as const;

const envSchema = Joi.object({
    PORT: Joi.number().port().empty("").default(3000),
    NODE_ENV: str()
        .valid(...NODE_ENVS)
        .default("development"),
    DATABASE_URL: str()
        .uri({ scheme: ["postgres", "postgresql"] })
        .required(),
    AI_SERVICE_URL: str()
        .uri({ scheme: ["http", "https"] })
        .when(
            "NODE_ENV",
            isProduction(Joi.required(), Joi.optional().default("http://localhost:8000")),
        ),
    AI_INTERNAL_API_KEY: str().when(
        "NODE_ENV",
        isProduction(Joi.required(), Joi.optional().default("")),
    ),
    // HS256 needs at least 256 bits of key material to be meaningful.
    JWT_SECRET: str().when(
        "NODE_ENV",
        isProduction(Joi.string().min(32).required(), Joi.optional().default("")),
    ),
})
    // process.env carries many unrelated variables (PATH, HOME, ...).
    .unknown(true);

interface RawEnv {
    PORT: number;
    NODE_ENV: (typeof NODE_ENVS)[number];
    DATABASE_URL: string;
    AI_SERVICE_URL: string;
    AI_INTERNAL_API_KEY: string;
    JWT_SECRET: string;
}

function loadEnv(source: NodeJS.ProcessEnv): RawEnv {
    const { value, error } = envSchema.validate(source, {
        abortEarly: false,
        convert: true,
        // Report the variable name only; never echo a (possibly secret) value.
        errors: { wrap: { label: false } },
    });

    if (error) {
        const problems = error.details.map((detail) => `  - ${detail.message}`).join("\n");
        throw new Error(`Invalid environment configuration:\n${problems}`);
    }

    return value as RawEnv;
}

const raw = loadEnv(process.env);

export const env = {
    port: raw.PORT,
    nodeEnv: raw.NODE_ENV,
    databaseUrl: raw.DATABASE_URL,
    aiServiceUrl: raw.AI_SERVICE_URL,
    aiInternalApiKey: raw.AI_INTERNAL_API_KEY,
    jwtSecret: raw.JWT_SECRET,
};

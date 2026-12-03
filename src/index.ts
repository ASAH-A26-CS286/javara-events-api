import { createApp } from "./app";
import { env } from "./config/env";

const SHUTDOWN_TIMEOUT_MS = 8_000;

const app = createApp();

const server = app.listen(env.port, () => {
    console.log(`javara-events-api running on http://localhost:${env.port}`);
});

// Cloud Run sends SIGTERM before stopping an instance and force-kills it ~10s
// later. Stop accepting connections, let in-flight requests finish, then exit.
function shutdown(signal: NodeJS.Signals) {
    console.log(`${signal} received, shutting down`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), SHUTDOWN_TIMEOUT_MS).unref();
}

process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);

/// <reference types="node" />
import "dotenv/config";
import { DEFAULT_SEED_TARGET_DIR, resolveSeedSourceDir, syncSeedFiles } from "./seed-utils";

export function parseSourceArg(argv: readonly string[]): string | undefined {
    for (let i = 0; i < argv.length; i++) {
        const arg = argv[i];
        if (arg === "--source" && argv[i + 1]) {
            return argv[i + 1];
        }
        if (arg.startsWith("--source=")) {
            return arg.slice("--source=".length);
        }
        if (!arg.startsWith("-")) {
            return arg;
        }
    }
    return undefined;
}

function run(): void {
    try {
        const cliArg = parseSourceArg(process.argv.slice(2));
        const sourceDir = resolveSeedSourceDir({
            cliArg,
            envSourceDir: process.env.SEED_SOURCE_DIR,
            cwd: process.cwd(),
        });

        const result = syncSeedFiles(sourceDir, DEFAULT_SEED_TARGET_DIR);
        console.log(`Berhasil menyalin ${result.copied.length} berkas CSV seed:`);
        console.log(`  Sumber : ${result.sourceDir}`);
        console.log(`  Tujuan : ${result.targetDir}`);
        for (const item of result.copied) {
            console.log(`  - ${item.file} (${item.bytes.toLocaleString("en-US")} byte)`);
        }
        console.log("Lanjutkan seeding database dengan: npm run db:seed");
    } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`Gagal menyalin berkas seed:\n${message}`);
        process.exitCode = 1;
    }
}

if (require.main === module) {
    run();
}

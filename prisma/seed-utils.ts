/// <reference types="node" />
import fs from "node:fs";
import path from "node:path";

export const REQUIRED_SEED_FILES = [
    "events_clean.csv",
    "registrations_clean.csv",
    "attendances_clean.csv",
    "feedbacks_clean.csv",
] as const;

export type RequiredSeedFile = (typeof REQUIRED_SEED_FILES)[number];

export const DEFAULT_SEED_TARGET_DIR = path.join(process.cwd(), "prisma", "seed-data");

export interface CopiedSeedFile {
    file: RequiredSeedFile;
    bytes: number;
}

export interface SyncSeedFilesResult {
    sourceDir: string;
    targetDir: string;
    copied: CopiedSeedFile[];
}

export function getMissingSeedFiles(dir: string): RequiredSeedFile[] {
    if (!fs.existsSync(dir)) {
        return [...REQUIRED_SEED_FILES];
    }

    return REQUIRED_SEED_FILES.filter((file) => {
        const fullPath = path.join(dir, file);
        try {
            return !fs.statSync(fullPath).isFile();
        } catch {
            return true;
        }
    });
}

export function assertSeedFilesExist(seedDir: string = DEFAULT_SEED_TARGET_DIR): void {
    const missing = getMissingSeedFiles(seedDir);
    if (missing.length === 0) {
        return;
    }

    throw new Error(
        [
            `Berkas CSV seed tidak lengkap di ${seedDir}.`,
            `Berkas yang belum ada: ${missing.join(", ")}.`,
            "Salin 4 berkas bersih dari repo javara-events-data dengan perintah:",
            "  npm run db:seed:sync -- ../javara-events-data/data/clean",
            "Atau set environment variable SEED_SOURCE_DIR lalu jalankan `npm run db:seed:sync`.",
        ].join("\n"),
    );
}

export function resolveSeedSourceDir(options: {
    cliArg?: string;
    envSourceDir?: string;
    cwd?: string;
}): string {
    const cwd = options.cwd ?? process.cwd();
    const rawInput = (options.cliArg ?? options.envSourceDir ?? "").trim();

    if (rawInput.length === 0) {
        return path.resolve(cwd, "..", "javara-events-data", "data", "clean");
    }

    const resolved = path.resolve(cwd, rawInput);
    const nestedCleanDir = path.join(resolved, "data", "clean");

    if (
        getMissingSeedFiles(resolved).length === REQUIRED_SEED_FILES.length &&
        fs.existsSync(nestedCleanDir) &&
        fs.statSync(nestedCleanDir).isDirectory()
    ) {
        return nestedCleanDir;
    }

    return resolved;
}

export function syncSeedFiles(
    sourceDir: string,
    targetDir: string = DEFAULT_SEED_TARGET_DIR,
): SyncSeedFilesResult {
    if (!fs.existsSync(sourceDir) || !fs.statSync(sourceDir).isDirectory()) {
        throw new Error(
            [
                `Direktori sumber data seed tidak ditemukan: ${sourceDir}`,
                "Pastikan repo javara-events-data sudah di-clone, lalu berikan path-nya:",
                "  npm run db:seed:sync -- /path/ke/javara-events-data/data/clean",
            ].join("\n"),
        );
    }

    const missing = getMissingSeedFiles(sourceDir);
    if (missing.length > 0) {
        throw new Error(
            [
                `Berkas CSV bersih di direktori sumber tidak lengkap (${sourceDir}).`,
                `Berkas yang belum ada: ${missing.join(", ")}.`,
                "Pastikan direktori menunjuk ke folder `data/clean` milik javara-events-data.",
            ].join("\n"),
        );
    }

    fs.mkdirSync(targetDir, { recursive: true });

    const copied: CopiedSeedFile[] = REQUIRED_SEED_FILES.map((file) => {
        const srcPath = path.join(sourceDir, file);
        const destPath = path.join(targetDir, file);
        fs.copyFileSync(srcPath, destPath);
        const bytes = fs.statSync(destPath).size;
        return { file, bytes };
    });

    return { sourceDir, targetDir, copied };
}

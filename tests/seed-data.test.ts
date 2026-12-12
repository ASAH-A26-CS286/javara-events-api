import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import {
    assertSeedFilesExist,
    getMissingSeedFiles,
    REQUIRED_SEED_FILES,
    resolveSeedSourceDir,
    syncSeedFiles,
} from "../prisma/seed-utils";
import { parseSourceArg } from "../prisma/sync-seed-data";

function withTempDir(fn: (dir: string) => void): void {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "javara-seed-test-"));
    try {
        fn(tmpDir);
    } finally {
        fs.rmSync(tmpDir, { recursive: true, force: true });
    }
}

function populateSeedFiles(dir: string, files: readonly string[] = REQUIRED_SEED_FILES): void {
    fs.mkdirSync(dir, { recursive: true });
    for (const file of files) {
        fs.writeFileSync(path.join(dir, file), `header\nvalue-for-${file}\n`, "utf8");
    }
}

void describe("seed-utils and sync-seed-data (Issue #6)", () => {
    void it("meloloskan validasi ketika seluruh 4 berkas CSV seed tersedia", () => {
        withTempDir((tmpDir) => {
            populateSeedFiles(tmpDir);
            assert.deepEqual(getMissingSeedFiles(tmpDir), []);
            assert.doesNotThrow(() => assertSeedFilesExist(tmpDir));
        });
    });

    void it("gagal dengan pesan jelas dan menyebut berkas yang hilang saat CSV tidak lengkap", () => {
        withTempDir((tmpDir) => {
            populateSeedFiles(tmpDir, ["events_clean.csv", "registrations_clean.csv"]);

            assert.deepEqual(getMissingSeedFiles(tmpDir), [
                "attendances_clean.csv",
                "feedbacks_clean.csv",
            ]);

            assert.throws(
                () => assertSeedFilesExist(tmpDir),
                (err: unknown) => {
                    assert.ok(err instanceof Error);
                    assert.match(err.message, /attendances_clean\.csv/);
                    assert.match(err.message, /feedbacks_clean\.csv/);
                    assert.match(err.message, /npm run db:seed:sync/);
                    return true;
                },
            );
        });
    });

    void it("mengurutkan prioritas sumber: CLI arg > SEED_SOURCE_DIR > sibling default dan mendeteksi subfolder data/clean", () => {
        withTempDir((tmpDir) => {
            const apiCwd = path.join(tmpDir, "javara-events-api");
            const dataRepoRoot = path.join(tmpDir, "javara-events-data");
            const dataClean = path.join(dataRepoRoot, "data", "clean");
            fs.mkdirSync(apiCwd, { recursive: true });
            populateSeedFiles(dataClean);

            // Default sibling
            assert.equal(resolveSeedSourceDir({ cwd: apiCwd }), dataClean);

            // Env SEED_SOURCE_DIR menunjuk root repo -> otomatis diarahkan ke data/clean
            assert.equal(
                resolveSeedSourceDir({ cwd: apiCwd, envSourceDir: "../javara-events-data" }),
                dataClean,
            );

            // CLI arg mengalahkan env
            const customDir = path.join(tmpDir, "custom-clean");
            populateSeedFiles(customDir);
            assert.equal(
                resolveSeedSourceDir({
                    cwd: apiCwd,
                    envSourceDir: "../javara-events-data/data/clean",
                    cliArg: customDir,
                }),
                customDir,
            );
        });
    });

    void it("mem-parsing argumen CLI posisional maupun flag --source", () => {
        assert.equal(parseSourceArg([]), undefined);
        assert.equal(parseSourceArg(["../data/clean"]), "../data/clean");
        assert.equal(parseSourceArg(["--source", "../data/clean"]), "../data/clean");
        assert.equal(parseSourceArg(["--source=../data/clean"]), "../data/clean");
    });

    void it("menyalin keempat berkas CSV secara lengkap ke folder tujuan", () => {
        withTempDir((tmpDir) => {
            const srcDir = path.join(tmpDir, "src");
            const dstDir = path.join(tmpDir, "dst", "seed-data");
            populateSeedFiles(srcDir);

            const result = syncSeedFiles(srcDir, dstDir);
            assert.equal(result.copied.length, 4);
            assert.deepEqual(getMissingSeedFiles(dstDir), []);

            for (const file of REQUIRED_SEED_FILES) {
                const content = fs.readFileSync(path.join(dstDir, file), "utf8");
                assert.equal(content, `header\nvalue-for-${file}\n`);
            }
        });
    });

    void it("menolak salin secara atomik jika direktori sumber tidak ada atau tidak lengkap", () => {
        withTempDir((tmpDir) => {
            const missingSrc = path.join(tmpDir, "tidak-ada");
            const dstDir = path.join(tmpDir, "dst");

            assert.throws(() => syncSeedFiles(missingSrc, dstDir), /tidak ditemukan/i);
            assert.equal(fs.existsSync(dstDir), false);

            const partialSrc = path.join(tmpDir, "partial");
            populateSeedFiles(partialSrc, ["events_clean.csv"]);
            assert.throws(() => syncSeedFiles(partialSrc, dstDir), /tidak lengkap/i);
            assert.equal(fs.existsSync(dstDir), false);
        });
    });
});

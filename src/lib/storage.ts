import { Storage } from "@google-cloud/storage";
import { env } from "../config/env";

export const PROMO_IMAGE_MIME_TYPE = "image/png";
export const MAX_PROMO_IMAGE_BYTES = 5_000_000;
export const DEFAULT_SIGNED_URL_MINUTES = 15;

export type PromoImageRatio = "4:5" | "9:16";

export const PROMO_IMAGE_DIMENSIONS: Record<PromoImageRatio, { width: number; height: number }> = {
    "4:5": { width: 1080, height: 1350 },
    "9:16": { width: 1080, height: 1920 },
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IHDR_TYPE = Buffer.from("IHDR", "ascii");
const MIN_PNG_IHDR_BYTES = 24;

// Tanpa keyFilename/projectId: kredensial diambil otomatis dari ADC (lokal) atau SA runtime (Cloud Run)
const storage = new Storage();

function getBucket() {
    if (!env.gcsBucket) {
        throw new Error("GCS_BUCKET belum diset");
    }

    return storage.bucket(env.gcsBucket);
}

/** Susun path objek standar sesuai kontrak: drafts/{eventId}/{draftId}-{4x5|9x16}.png */
export function buildPromoImagePath(
    eventId: string,
    draftId: string,
    ratio: PromoImageRatio,
): string {
    const ratioSlug = ratio === "4:5" ? "4x5" : "9x16";
    return `drafts/${eventId}/${draftId}-${ratioSlug}.png`;
}

/** Baca dimensi (width, height) dari chunk IHDR PNG. */
export function parsePngDimensions(data: Buffer): { width: number; height: number } {
    if (
        data.byteLength < MIN_PNG_IHDR_BYTES ||
        !data.subarray(0, PNG_SIGNATURE.byteLength).equals(PNG_SIGNATURE) ||
        !data.subarray(12, 16).equals(PNG_IHDR_TYPE)
    ) {
        throw new Error("Header IHDR PNG tidak valid");
    }

    const width = data.readUInt32BE(16);
    const height = data.readUInt32BE(20);
    if (width === 0 || height === 0) {
        throw new Error("Dimensi PNG tidak valid");
    }

    return { width, height };
}

/** Validasi tipe MIME, signature PNG, dan batas ukuran file (maks 5 MB). */
export function validatePromoPngBuffer(data: Buffer, contentType: string): void {
    if (contentType !== PROMO_IMAGE_MIME_TYPE) {
        throw new Error(`Tipe konten gambar harus ${PROMO_IMAGE_MIME_TYPE}`);
    }

    if (data.byteLength === 0) {
        throw new Error("File gambar kosong");
    }

    if (data.byteLength > MAX_PROMO_IMAGE_BYTES) {
        throw new Error(`Ukuran gambar melebihi batas ${MAX_PROMO_IMAGE_BYTES} byte`);
    }

    if (
        data.byteLength < PNG_SIGNATURE.byteLength ||
        !data.subarray(0, PNG_SIGNATURE.byteLength).equals(PNG_SIGNATURE)
    ) {
        throw new Error("Isi file bukan PNG yang valid");
    }
}

/** Validasi lengkap PNG (MIME, ukuran maks 5 MB, signature, dan dimensi sesuai rasio kontrak). */
export function validatePromoPngForRatio(
    data: Buffer,
    contentType: string,
    ratio: PromoImageRatio,
): { width: number; height: number } {
    validatePromoPngBuffer(data, contentType);
    const dimensions = parsePngDimensions(data);
    const expected = PROMO_IMAGE_DIMENSIONS[ratio];

    if (dimensions.width !== expected.width || dimensions.height !== expected.height) {
        throw new Error(
            `Dimensi PNG untuk rasio ${ratio} harus ${expected.width}x${expected.height}, diterima ${dimensions.width}x${dimensions.height}`,
        );
    }

    return dimensions;
}

/** Simpan file ke bucket privat dan kembalikan path objek (yang disimpan ke DB). */
export async function uploadObject(
    path: string,
    data: Buffer,
    contentType: string,
): Promise<string> {
    await getBucket().file(path).save(data, { contentType, resumable: false });
    return path;
}

/** Buat URL baca sementara (default 15 menit) beserta waktu kedaluwarsanya. */
export async function getSignedReadUrlWithExpiry(
    path: string,
    minutes = DEFAULT_SIGNED_URL_MINUTES,
): Promise<{ url: string; expiresAt: string }> {
    const expiresMs = Date.now() + minutes * 60 * 1000;
    const [url] = await getBucket().file(path).getSignedUrl({
        version: "v4",
        action: "read",
        expires: expiresMs,
    });

    return {
        url,
        expiresAt: new Date(expiresMs).toISOString(),
    };
}

/** Buat URL baca sementara (default 15 menit) untuk front-end. */
export async function getSignedReadUrl(
    path: string,
    minutes = DEFAULT_SIGNED_URL_MINUTES,
): Promise<string> {
    const { url } = await getSignedReadUrlWithExpiry(path, minutes);
    return url;
}

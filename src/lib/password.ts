import crypto from "node:crypto";

export function hashPassword(plainPassword: string): string {
    const salt = crypto.randomBytes(16).toString("hex");
    const derived = crypto.scryptSync(plainPassword, salt, 64).toString("hex");
    return `${salt}:${derived}`;
}

export function verifyPassword(plainPassword: string, storedHash: string): boolean {
    if (!storedHash || !plainPassword) return false;

    const parts = storedHash.split(":");
    if (parts.length !== 2 || parts[0].length === 0 || parts[1].length === 0) {
        return false;
    }

    const [salt, originalHex] = parts;
    const derivedBuf = crypto.scryptSync(plainPassword, salt, 64);
    const originalBuf = Buffer.from(originalHex, "hex");
    if (derivedBuf.length !== originalBuf.length) return false;
    return crypto.timingSafeEqual(derivedBuf, originalBuf);
}

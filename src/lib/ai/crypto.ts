import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

export interface EncryptedSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
  last4: string;
}

const ALGORITHM = "aes-256-gcm";
const IV_BYTES = 12;

function loadEncryptionKey(): Buffer {
  if (typeof window !== "undefined") {
    throw new Error("Encryption utilities cannot run in browser code.");
  }

  const raw = process.env.AI_PROVIDER_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new Error(
      "AI_PROVIDER_ENCRYPTION_KEY is not configured. Generate one with: node -e \"console.log(require('crypto').randomBytes(32).toString('base64'))\"",
    );
  }

  // Support either 32-byte base64 or 64-character hex
  const buf = /^[0-9a-f]{64}$/i.test(raw) ? Buffer.from(raw, "hex") : Buffer.from(raw, "base64");
  if (buf.length !== 32) {
    throw new Error(
      "AI_PROVIDER_ENCRYPTION_KEY must decode to exactly 32 bytes (256 bits) for AES-256-GCM.",
    );
  }
  return buf;
}

export function isEncryptionConfigured(): boolean {
  try {
    loadEncryptionKey();
    return true;
  } catch {
    return false;
  }
}

export function encryptApiKey(plaintextKey: string): EncryptedSecret {
  const key = loadEncryptionKey();
  const clean = plaintextKey.trim();
  if (clean.length < 8) {
    throw new Error("API key appears too short to be valid.");
  }

  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(clean, "utf8"), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return {
    ciphertext: encrypted.toString("base64"),
    iv: iv.toString("base64"),
    authTag: authTag.toString("base64"),
    last4: clean.slice(-4),
  };
}

export function decryptApiKey(
  secret: Pick<EncryptedSecret, "ciphertext" | "iv" | "authTag">,
): string {
  const key = loadEncryptionKey();
  const iv = Buffer.from(secret.iv, "base64");
  const authTag = Buffer.from(secret.authTag, "base64");
  const ciphertext = Buffer.from(secret.ciphertext, "base64");

  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString("utf8");
}

export function maskApiKey(last4: string): string {
  return `••••••••${last4}`;
}

import crypto from "crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

let cachedEncryptionKey: Buffer | null = null;

function getEncryptionKey(): Buffer {
  if (cachedEncryptionKey) return cachedEncryptionKey;
  const masterSecret =
    process.env.FLOW_AI_ENCRYPTION_SECRET?.trim() ||
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    "flow-rh-ephemeral-vault-fallback";

  cachedEncryptionKey = crypto.scryptSync(
    masterSecret,
    "flow-rh-ai-key-vault-salt-v1",
    32
  );
  return cachedEncryptionKey;
}

export function encryptApiKey(plainKey: string): {
  encrypted: string;
  iv: string;
  tag: string;
  hint: string;
} {
  const cleaned = plainKey.trim();
  const key = getEncryptionKey();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  const encryptedBuf = Buffer.concat([cipher.update(cleaned, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return {
    encrypted: encryptedBuf.toString("base64"),
    iv: iv.toString("base64"),
    tag: tag.toString("base64"),
    hint: maskApiKeyHint(cleaned)
  };
}

export function decryptApiKey(
  encryptedB64: string,
  ivB64: string,
  tagB64: string
): string {
  const key = getEncryptionKey();
  const iv = Buffer.from(ivB64, "base64");
  const tag = Buffer.from(tagB64, "base64");
  const encrypted = Buffer.from(encryptedB64, "base64");

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
  return decrypted.toString("utf8");
}

export function maskApiKeyHint(rawKey: string): string {
  const cleaned = rawKey.trim();
  if (cleaned.length <= 4) return "••••";
  return `••••${cleaned.slice(-4)}`;
}

import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

// Mailbox credentials (IMAP password, Gmail tokens) are stored encrypted with AES-256-GCM, so a leaked
// database or backup does not hand out access to the eSIM mailboxes.
//
// Key: CREDENTIALS_ENCRYPTION_KEY (base64, 32 bytes: `openssl rand -base64 32`). Unset = a key derived from
// JWT_SECRET, so no env change is needed to deploy - but then rotating JWT_SECRET makes stored credentials
// unreadable (reconnect the mailboxes). A value without the prefix is a plaintext row written before this
// change: it is read as is and encrypted the next time it is saved.
const PREFIX = "enc:v1:";

function key(): Buffer {
  const configured = process.env.CREDENTIALS_ENCRYPTION_KEY?.trim();
  if (configured) {
    const buf = Buffer.from(configured, "base64");
    if (buf.length !== 32) throw new Error("CREDENTIALS_ENCRYPTION_KEY must be 32 bytes, base64");
    return buf;
  }
  const jwtSecret = process.env.JWT_SECRET;
  if (!jwtSecret) throw new Error("JWT_SECRET must be set (see server/.env.example)");
  return createHmac("sha256", jwtSecret).update("mailbox-credentials").digest();
}

export function isEncryptedSecret(value: string): boolean {
  return value.startsWith(PREFIX);
}

export function encryptSecret(plain: string): string;
export function encryptSecret(plain: string | null | undefined): string | null | undefined;
export function encryptSecret(plain: string | null | undefined) {
  if (plain === null || plain === undefined || plain === "" || isEncryptedSecret(plain)) return plain;
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return PREFIX + [iv, cipher.getAuthTag(), body].map((b) => b.toString("base64")).join(".");
}

export function decryptSecret(stored: string): string;
export function decryptSecret(stored: string | null | undefined): string | null | undefined;
export function decryptSecret(stored: string | null | undefined) {
  if (!stored || !isEncryptedSecret(stored)) return stored;
  const [iv, tag, body] = stored.slice(PREFIX.length).split(".").map((part) => Buffer.from(part, "base64"));
  const decipher = createDecipheriv("aes-256-gcm", key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString("utf8");
}

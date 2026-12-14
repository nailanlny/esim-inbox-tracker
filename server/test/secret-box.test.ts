import assert from "node:assert/strict";
import { test } from "node:test";

// Mailbox credentials at rest.
process.env.JWT_SECRET = "secret-box-test-only";

test("encrypts with a fresh IV and reads it back", async () => {
  const { encryptSecret, decryptSecret, isEncryptedSecret } = await import("../src/lib/secretBox");
  const a = encryptSecret("imap-pass");
  const b = encryptSecret("imap-pass");
  assert.ok(isEncryptedSecret(a));
  assert.notEqual(a, b);
  assert.ok(!a.includes("imap-pass"));
  assert.equal(decryptSecret(a), "imap-pass");
});

test("plaintext rows from before keep working, and nothing is encrypted twice", async () => {
  const { encryptSecret, decryptSecret } = await import("../src/lib/secretBox");
  assert.equal(decryptSecret("old-plain"), "old-plain");
  assert.equal(decryptSecret(null), null);
  assert.equal(encryptSecret(undefined), undefined);
  assert.equal(encryptSecret(""), "");
  const once = encryptSecret("x");
  assert.equal(encryptSecret(once), once);
});

test("a tampered value is refused, not read as garbage", async () => {
  const { encryptSecret, decryptSecret } = await import("../src/lib/secretBox");
  const value = encryptSecret("token");
  const tampered = value.slice(0, -2) + (value.endsWith("A") ? "B" : "A") + value.slice(-1);
  assert.throws(() => decryptSecret(tampered));
});

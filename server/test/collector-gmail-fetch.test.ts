import assert from "node:assert/strict";
import { test } from "node:test";
import { pickGmailMessagesToFetch } from "../src/collector/gmailSource";

test("a backlog behind already-handled mail is still reached, oldest first", () => {
  // Gmail lists newest first: n800 is the newest, n1 the oldest. The newest 200 are handled.
  const newestFirst = Array.from({ length: 800 }, (_, i) => `n${800 - i}`);
  const handled = new Set(newestFirst.slice(0, 200));

  const picked = pickGmailMessagesToFetch(newestFirst, (id) => handled.has(id), 100);

  assert.equal(picked.length, 100);
  assert.equal(picked[0], "n1");
  assert.equal(picked[99], "n100");
  assert.ok(picked.every((id) => !handled.has(id)));
});

test("nothing left to fetch when every listed message was handled", () => {
  assert.deepEqual(pickGmailMessagesToFetch(["a", "b"], () => true, 100), []);
});

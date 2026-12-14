import assert from "node:assert/strict";
import { test } from "node:test";
import { isCollectorProviderSender, isIgnoredCollectorSender } from "../src/constants";

test("with no allow-list configured, every sender is accepted", () => {
  delete process.env.COLLECTOR_ALLOWED_SENDERS;
  assert.equal(isCollectorProviderSender("anyone@example.com"), true);
});

test("COLLECTOR_ALLOWED_SENDERS limits who may add eSIMs and barcodes", () => {
  process.env.COLLECTOR_ALLOWED_SENDERS = "noreply@provider.example, esim@provider.example";
  try {
    assert.equal(isCollectorProviderSender("noreply@provider.example"), true);
    assert.equal(isCollectorProviderSender("Provider eSIM <ESIM@provider.example>"), true);
    assert.equal(isCollectorProviderSender("sales@provider.example"), false);
  } finally {
    delete process.env.COLLECTOR_ALLOWED_SENDERS;
  }
});

test("COLLECTOR_IGNORED_SENDERS are skipped", () => {
  process.env.COLLECTOR_IGNORED_SENDERS = "billing@provider.example";
  try {
    assert.equal(isIgnoredCollectorSender("Billing <Billing@provider.example>"), true);
    assert.equal(isIgnoredCollectorSender("esim@provider.example"), false);
  } finally {
    delete process.env.COLLECTOR_IGNORED_SENDERS;
  }
});

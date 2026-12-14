import assert from "node:assert/strict";
import { test } from "node:test";
import { extractEsimData } from "../src/collector/extractor";

// Shaped like a provider email that prints the SM-DP+ Address and activation code as labeled
// fields (the QR itself encodes "LPA:1$smdp.example.com$AB-1CD2E3-4FG5H6I$"), so the activation
// code must keep both dashes. All values are made up.
const LABELED_HTML = `<p>Your eSIM details</p><p>MSISDN : 628000000007</p><p>Kode PUK : 12345678</p>
<img height="100" src="cid:qrcodeesim" width="100"/>
<p>SM-DP+ Address dan kode aktivasi di bawah secara manual.</p>
<p>SM-DP+ Address : smdp.example.com</p><p>Activation Code : AB-1CD2E3-4FG5H6I</p>
<p>Android devices, enter this code: AB-1CD2E3-4FG5H6I</p>`;

function providerEmail(html: string) {
  return {
    messageId: "<test@provider.example>",
    subject: "Your eSIM is ready - scan the QR code",
    sender: "esim@provider.example",
    receivedAt: new Date(),
    text: "",
    html,
    attachments: [{ filename: "qrcode.png", contentType: "image/png", content: Buffer.from("png") }],
  };
}

test("activation code keeps a dash that sits between two digits", () => {
  const extracted = extractEsimData(providerEmail(LABELED_HTML));
  assert.equal(extracted.activationCode, "AB-1CD2E3-4FG5H6I");
  assert.equal(extracted.smDpAddress, "smdp.example.com");
  assert.equal(extracted.msisdn, "628000000007");
  assert.equal(extracted.puk, "12345678");
});

test("an LPA payload in the text keeps its dashes too", () => {
  const extracted = extractEsimData(providerEmail("<p>MSISDN : 0800-0000-0008</p><p>LPA:1$smdp.example.com$AB-1CD246-998XYZ</p>"));
  assert.equal(extracted.activationCode, "LPA:1$smdp.example.com$AB-1CD246-998XYZ");
  assert.equal(extracted.qrCodeData, "LPA:1$smdp.example.com$AB-1CD246-998XYZ");
  // Number fields are still read through separators.
  assert.equal(extracted.msisdn, "080000000008");
});

test("provider display names can be configured per domain", () => {
  process.env.COLLECTOR_PROVIDER_NAMES = "acme-mobile.example=ACME Mobile";
  try {
    const extracted = extractEsimData({ ...providerEmail(LABELED_HTML), sender: "noreply@mail.acme-mobile.example" });
    assert.equal(extracted.provider, "ACME Mobile");
  } finally {
    delete process.env.COLLECTOR_PROVIDER_NAMES;
  }
});

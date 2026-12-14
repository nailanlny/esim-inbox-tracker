export interface RawEmailAttachment {
  filename: string;
  contentType: string;
  content?: Buffer; // actual bytes, when the source fetched them (see imapSource/gmailSource)
}

export interface RawEmailContent {
  messageId: string;
  subject: string;
  sender: string;
  receivedAt: Date;
  text: string;
  html?: string;
  attachments: RawEmailAttachment[];
}

export interface ExtractedEsimData {
  iccid?: string;
  msisdn?: string;
  providerRef?: string;
  provider?: string;
  activationCode?: string;
  smDpAddress?: string;
  puk?: string;
  qrCodeData?: string;
  qrImagePath?: string;
  hasQrAttachment: boolean;
}

// Heuristics for extracting eSIM metadata from email content. Real provider formats vary - one
// common shape sends: MSISDN + a "No. Pendaftaran" (registration number) reference, a QR code as a genuine image attachment (no
// LPA text anywhere, and no ICCID at all). This logic also still recognizes the GSMA activation
// code standard ("LPA:1$...") for providers that do expose the QR payload as text (e.g. our mock
// mode). Expect to keep tuning this as more real provider formats show up.
const ACTIVATION_CODE_REGEX = /LPA:1\$[^\s<>"']+/i;
// Some providers' emails don't expose the GSMA "LPA:1$..." payload as text - they print
// the SM-DP+ Address and activation code as separate labeled fields instead, with the activation
// code itself in a provider-specific format (e.g. "AB-123CDE-4FG5HIJ") rather than the LPA string.
const LABELED_ACTIVATION_CODE_REGEX = /Activation\s*Code\s*:?\s*([A-Z0-9-]{6,})/i;
// Colon required (unlike the other labeled-field regexes) and the captured value must contain a
// dot: some provider emails introduce both fields together in a lead-in sentence like "...SM-DP+
// Address dan Kode Aktivasi Anda..." (Indonesian "dan" = "and") before the real labeled field
// appears further down - without these constraints this used to match that intro line and capture
// the literal word "dan" instead of the real address (e.g. "smdp.example.com").
const SM_DP_ADDRESS_REGEX = /SM-DP\+\s*Address\s*:\s*(\S+\.\S+)/i;
const PUK_REGEX = /(?:Kode\s*)?PUK\s*:?\s*(\d{6,10})/i;
const ICCID_REGEX = /\b89\d{16,20}\b/; // ICCID usually starts with "89" (ITU-T E.118), 18-22 digits
const MSISDN_REGEX = /\b(?:\+?62|0)8\d{8,11}\b/; // Indonesian mobile numbers
const PROVIDER_REF_REGEX = /(?:No\.?|Nomor)\s*Pendaftaran\s*:?\s*(\S+)/i; // e.g. "No. Pendaftaran : 4570543"
const SENDER_NAME_REGEX = /^"?([^"<]+?)"?\s*<[^>]+>$/; // e.g. `ACME MOBILE <esim@acme-mobile.example>` -> "ACME MOBILE"
const SENDER_DOMAIN_REGEX = /@([\w.-]+)/;

// Personal/webmail domains don't identify a provider (e.g. an eSIM mailbox account that's
// itself a Gmail address, or a provider misconfigured to send from a personal account) - fall
// through to the generic "Provider X" default rather than showing "Gmail" as if it were one.
const PERSONAL_EMAIL_DOMAINS = new Set(["gmail.com", "yahoo.com", "yahoo.co.id", "outlook.com", "hotmail.com", "icloud.com"]);

// Provider domains where Title-casing the domain label wouldn't read right, from
// COLLECTOR_PROVIDER_NAMES ("domain=Display Name" pairs, comma-separated, e.g.
// "acme-mobile.example=ACME Mobile"). Anything else falls back to Title-casing the domain label,
// which is good enough for most providers.
function knownProviderDomains(): Record<string, string> {
  const pairs = (process.env.COLLECTOR_PROVIDER_NAMES ?? "").split(",");
  const result: Record<string, string> = {};
  for (const pair of pairs) {
    const [domain, ...name] = pair.split("=");
    if (domain?.trim() && name.join("=").trim()) result[domain.trim().toLowerCase()] = name.join("=").trim();
  }
  return result;
}

// Matches the domain itself or any subdomain of it (e.g. a bulk-mail/ESP subdomain like
// "e.acme-mobile.example" or "mail.acme-mobile.example") - without this, a sender on a subdomain would miss
// the exact-match lookup below and fall through to the generic per-label title-casing, which
// produces a useless single-letter name whenever that subdomain's first label happens to be
// one character (e.g. "x.acme-mobile.example" -> "X").
function matchKnownProviderDomain(domain: string): string | undefined {
  const known = knownProviderDomains();
  if (known[domain]) return known[domain];
  for (const [knownDomain, name] of Object.entries(known)) {
    if (domain.endsWith(`.${knownDomain}`)) return name;
  }
  return undefined;
}

// Providers identify themselves by their sender display name (e.g. "ACME MOBILE
// <esim@acme-mobile.example>"), not a fixed "Provider X" - use it instead of the generic schema
// default so Inventory shows who an eSIM actually came from. Some providers send with no display
// name at all (just a bare address), so fall back to deriving a readable name from the sender's
// domain instead of leaving it as the generic default.
function extractProviderName(sender: string): string | undefined {
  const displayName = sender.match(SENDER_NAME_REGEX)?.[1].trim();
  if (displayName) return displayName;

  const domain = sender.match(SENDER_DOMAIN_REGEX)?.[1]?.toLowerCase();
  if (!domain || PERSONAL_EMAIL_DOMAINS.has(domain)) return undefined;
  const known = matchKnownProviderDomain(domain);
  if (known) return known;

  const label = domain.split(".")[0];
  return label.charAt(0).toUpperCase() + label.slice(1);
}

// Picks the attachment that's actually the QR/barcode, not a logo or social-media icon riding
// along in the same email (a real provider email had 8 image attachments - header, footer,
// facebook/instagram/twitter icons, app store badges - and only one, named "qrCode", was the
// real thing). Some providers send the QR/barcode as a PDF instead of an image (e.g. a whole
// "eSIM installation guide" PDF with the QR embedded on one page) - those are recognized too,
// same as an image attachment, since qrImagePath just stores whatever bytes the provider sent.
// Falls back to the largest candidate present when no filename gives it away - a real QR/barcode
// (or the PDF containing it) is almost always bigger than a tiny brand icon, so this is a better
// last resort than refusing to pick anything (which would wrongly mark a genuine QR email as
// having none).
function isBarcodeAttachment(attachment: RawEmailAttachment): boolean {
  return attachment.contentType.startsWith("image/") || attachment.contentType === "application/pdf";
}

function findQrAttachment(attachments: RawEmailAttachment[]): RawEmailAttachment | undefined {
  const candidates = attachments.filter(isBarcodeAttachment);
  const byName = candidates.find((a) => /qr|barcode|kode/i.test(a.filename));
  if (byName) return byName;
  if (candidates.length === 0) return undefined;
  return candidates.reduce((largest, a) => ((a.content?.length ?? 0) > (largest.content?.length ?? 0) ? a : largest));
}

// Strips markup before any regex runs against it, so a match can't span into (or be hijacked
// by) HTML tags/attributes - e.g. a provider reference regex capturing `<strong>4570543</strong>`
// instead of just `4570543`, or an ICCID-shaped tracking id hiding in a `<script>`/`<style>` block
// or an href/src attribute getting mistaken for a real ICCID.
function stripHtmlNoise(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");
}

// Collapses separators providers sometimes format phone/reference numbers with (e.g.
// "0812-3456-7890" or "0812 3456 7890") so digit-run regexes like MSISDN_REGEX still match.
// Only for the number fields: run on an activation code it eats the dash in "AB-1CD2E3-4FG5H6I"
// (-> "AB-1CD2E34FG5H6I", a code the SM-DP+ rejects), and on an SM-DP+ Address it could join
// the labels of an IP-style host.
function normalizeDigitSeparators(text: string): string {
  return text.replace(/(\d)[-.\s]+(?=\d)/g, "$1");
}

export function extractEsimData(email: RawEmailContent): ExtractedEsimData {
  const rawBody = `${email.text}\n${stripHtmlNoise(email.html ?? "")}`;
  const numberBody = normalizeDigitSeparators(rawBody);

  const activationMatch = rawBody.match(ACTIVATION_CODE_REGEX);
  const labeledActivationMatch = rawBody.match(LABELED_ACTIVATION_CODE_REGEX);
  const smDpAddressMatch = rawBody.match(SM_DP_ADDRESS_REGEX);
  const pukMatch = numberBody.match(PUK_REGEX);
  const iccidMatch = numberBody.match(ICCID_REGEX);
  const msisdnMatch = numberBody.match(MSISDN_REGEX);
  const providerRefMatch = numberBody.match(PROVIDER_REF_REGEX);
  const qrAttachment = findQrAttachment(email.attachments);

  // Store the QR exactly as the provider sent it - never fabricate a QR image from unrelated
  // text, since Ops may actually scan whatever is shown here.
  const qrImagePath = qrAttachment?.content
    ? `data:${qrAttachment.contentType};base64,${qrAttachment.content.toString("base64")}`
    : undefined;

  return {
    activationCode: activationMatch?.[0] ?? labeledActivationMatch?.[1],
    smDpAddress: smDpAddressMatch?.[1],
    puk: pukMatch?.[1],
    iccid: iccidMatch?.[0],
    msisdn: msisdnMatch?.[0],
    providerRef: providerRefMatch?.[1],
    provider: extractProviderName(email.sender),
    qrCodeData: activationMatch?.[0], // only set when the email exposes the payload as text
    qrImagePath,
    hasQrAttachment: Boolean(qrAttachment) || Boolean(activationMatch) || Boolean(labeledActivationMatch),
  };
}

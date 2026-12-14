// How a status value reads on screen: "LOGIN_NOT_AVAILABLE" -> "Login Not Available". The raw
// value stays what's sent to and stored by the server - only the text people read changes, the
// same words on every page.
const WORDS: Record<string, string> = { ESIM: "eSIM", SIM: "SIM", OTP: "OTP" };

export function statusLabel(value: string | null | undefined): string {
  if (!value) return "-";
  return value
    .split("_")
    .filter(Boolean)
    .map((word) => WORDS[word.toUpperCase()] ?? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
    .join(" ");
}

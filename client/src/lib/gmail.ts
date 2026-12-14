// Message-Id headers are usually wrapped in <>; Gmail's rfc822msgid: search operator expects
// them without the angle brackets. Shared by Inventory (Esim.sourceEmailRef) and Logs
// (EmailLog.messageId) - both store the same RFC822 Message-Id value.
export function gmailSearchUrl(messageId: string): string {
  const bare = messageId.replace(/^<|>$/g, "");
  return `https://mail.google.com/mail/u/0/#search/rfc822msgid%3A${encodeURIComponent(bare)}`;
}

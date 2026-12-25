// Customer emails through Resend (https://resend.com, no extra npm package).
//
// Setup (once):
//   1. Resend -> Domains: add gazellekey.com and add the DNS records it shows
//   2. Resend -> API Keys: create one with "Sending access"
//   3. Put these in .env (and in the Vercel project settings):
//        RESEND_API_KEY
//        EMAIL_FROM       (an address on the verified domain)
//        EMAIL_REPLY_TO   (the mailbox you read; customers' replies go there)

const SEND_URL = "https://api.resend.com/emails";
const TIMEOUT_MS = 10_000; // a slow mail server must not hold up an order

function config() {
  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.EMAIL_FROM?.trim();
  if (!apiKey || !from) {
    return null;
  }
  return { apiKey, from, replyTo: process.env.EMAIL_REPLY_TO?.trim() || null };
}

// Throws when the email was not accepted, also when email is not set up, so
// the message history never says SENT for an email that did not go out.
// onceKey: Resend sends only one email per key, even if the request is repeated.
export async function sendEmail(to: string, subject: string, text: string, onceKey?: string) {
  const settings = config();
  if (settings == null) {
    console.log(`[email not set up] to ${to}: ${subject}\n${text}`);
    throw new Error("Email is not set up (RESEND_API_KEY and EMAIL_FROM).");
  }
  const response = await fetch(SEND_URL, {
    method: "POST",
    headers: {
      authorization: `Bearer ${settings.apiKey}`,
      "content-type": "application/json",
      ...(onceKey ? { "idempotency-key": onceKey } : {}),
    },
    body: JSON.stringify({
      from: settings.from,
      to: [to],
      subject: subject,
      text: text,
      ...(settings.replyTo ? { reply_to: settings.replyTo } : {}),
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    throw new Error(`Email to ${to} failed: ${body.message ?? response.status}`);
  }
}

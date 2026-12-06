# Email setup (Resend)

Ascend OS sends one-to-one email from the Inbox and mentee payment / renewal
reminders through [Resend](https://resend.com). Replies come back into the
lead's thread. Marketing email (newsletters, launches, nurture sequences)
stays in Kit.

One Resend account serves the whole deployment. Each workspace sends from its
own verified domain.

## 1. Resend account and API key (once per deployment)

1. Create a Resend account.
2. API Keys → Create API key → permission **Full access**. Ascend OS adds and
   checks sending domains through the API, which a Sending-access key can't do.
3. Webhooks → Add endpoint:
   - URL: `https://<your app>/api/public/resend` (Integrations → Email shows
     the exact URL)
   - Events: every `email.*` event (sent, delivered, delivery_delayed, bounced,
     complained, opened, clicked, failed, suppressed, received)
   - Copy the endpoint's **signing secret** (`whsec_…`).
4. In Vercel → Project → Settings → Environment Variables, add
   `RESEND_API_KEY` and `RESEND_WEBHOOK_SECRET`, then redeploy. `APP_URL`
   (or `TWILIO_WEBHOOK_BASE_URL`) must be set too: unsubscribe links are built
   from it.
5. Integrations → Email → **Test connection** should say Resend accepted the key.

## 2. A sending domain (once per workspace)

Use a subdomain, for example `mail.yourbrand.com`. Replies need an MX record
on the sending domain, and on a subdomain that never touches the main
domain's inbox.

1. Integrations → Email: the address before the @ (`team`), the domain, and
   the From name (the business name). Add domain.
2. Add every DNS record shown (DKIM, SPF, and MX for sending and for replies)
   where the domain's DNS lives. Copy each value exactly.
3. **Check DNS**. Email turns on once Resend reports the domain Verified.
   That can take a few minutes to an hour.

## What happens after that

- **Inbox → Email**: a rep writes a subject and message. It goes out from
  `"Rep name" <team@mail.yourbrand.com>` with a one-line unsubscribe footer and
  a one-click List-Unsubscribe header. Emailing a new lead claims it and counts
  as reaching out, like a text or a call.
- **Replies** to that address are fetched from Resend and shown in the lead's
  thread (matched on their email address), without the quoted text underneath.
- **Delivered / opened / bounced** show under each email. A permanent bounce,
  a spam report, or an unsubscribe adds the address to `email_suppressions`.
  Nobody in the workspace can email it again until a manager removes the row.
- **Payments → Renewal & payment-plan communications**: email reminders queued
  while email is set up send at 9am on their date (the scheduler checks every
  minute). Reminders queued before email was set up show "Send on its date".

## Notes

- Commercial email in the US needs the sender's postal address
  (CAN-SPAM). Include it in your signature until there's a workspace setting
  for it.
- Removing a domain in Ascend OS stops sending from it. The domain stays in
  the Resend account.

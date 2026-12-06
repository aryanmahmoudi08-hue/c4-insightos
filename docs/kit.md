# Kit (marketing email)

Kit keeps a workspace's newsletters, lead magnets and sequences. Ascend OS does
not send marketing email and does not write anything to Kit. It listens: what a
lead does in Kit shows on that lead's thread in the Inbox and on their Lead
Journey.

## Connecting

1. In Kit, open **Settings -> Developer** and create a **v4 API key**.
2. In Ascend OS, an owner or admin opens **Integrations -> Marketing email**,
   pastes the key and clicks **Connect**.

Ascend OS then:

- checks the key with Kit (`GET /v4/account`) and shows the Kit account name;
- adds a webhook endpoint called **Ascend OS** in that Kit account, pointing
  at `https://<app>/api/public/kit?connection_id=<this workspace's connection>`;
- stores the key and the endpoint's signing secret server-side only
  (`connector_oauth_tokens`, which no signed-in user can read).

The panel shows Kit's own status for the webhook (active or turned off), when
Kit last delivered, and how many Kit events landed on lead threads in the last
30 days. **Use a different key** replaces the webhook; **Disconnect** deletes
it from Kit. After a disconnect, any delivery Kit still retries gets a 410 so
Kit stops.

`APP_URL` must be the public address of the app: Kit refuses to send to
private or local addresses, so connecting from `localhost` fails at Kit.

## What shows on a thread

| Kit event | On the thread |
| --- | --- |
| `subscriber.subscribed_to_form` | Joined the Kit form "Free guide" |
| `subscriber.added_to_sequence` | Started the Kit sequence "Welcome series" |
| `subscriber.sequence_completed` | Finished the Kit sequence "Welcome series" |
| `subscriber.tag_added` / `tag_removed` | Tagged "customer" in Kit / Tag "customer" removed in Kit |
| `subscriber.unsubscribed` | Unsubscribed from Kit emails (marked red) |
| `subscriber.bounced` | A Kit email to them bounced (marked red) |
| `subscriber.complained` | Marked a Kit email as spam (marked red) |

Kit doesn't yet offer link clicks, opens or purchases on its webhook
endpoints (they're listed as planned), so those aren't shown.

## Rules

- **Only existing leads.** An event is matched to a lead by email (any case).
  Someone who is only a Kit subscriber is not turned into a lead; the delivery
  still succeeds and they're counted as "not a lead" in the response.
- **Once per event.** Each event is stored with Kit's event id
  (`lead_events.external_id = kit:<id>`), so Kit's retries don't double it.
- **Signed or refused.** Every delivery's `X-Kit-Signature` (HMAC-SHA256 of
  `t.body` with the endpoint secret, 5-minute tolerance) is checked before the
  body is read. Refusals are counted on the Integrations page like every other
  webhook (`withRejectionLog`).
- **Separate consent.** A Kit unsubscribe, bounce or spam report is shown, not
  copied into `email_suppressions`: it's about Kit's marketing list. Email a rep
  or an automation sends through Resend has its own unsubscribe link and
  suppression list.

## Code

- `src/lib/kit-events.ts`: events subscribed to, delivery parsing, thread titles (pure).
- `src/lib/kit-signature.ts`: signature check.
- `src/lib/kit.server.ts`: connect, status, disconnect, and filing deliveries.
- `src/routes/api/public/kit.ts`: the webhook route.
- `src/components/kit-setup-panel.tsx`: the Integrations panel.
- Tests: `src/lib/kit.test.ts`, `src/lib/__integration__/kit.integration.test.ts` (Kit's API faked).

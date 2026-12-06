# Automations

Automations send texts and emails on their own when something Ascend OS
records happens. They live on **Sales Tracking → Automations** (owners,
admins and sales managers; reps don't see the page).

Rules every automation follows:

- **Off until a manager turns it on.** Turning one on shows what it will do
  first.
- **Never late.** A step whose moment passed (the scheduler was down, the
  call was booked at short notice, the automation was just turned on) is
  skipped with the reason, never sent as a stale burst.
- **Never with a hole.** A message that uses a `{field}` the call doesn't
  have (no meeting link, no business time zone) is skipped, not sent blank.
- **Same rules as a rep.** Texts go from the workspace's Sendblue line and
  emails from its Resend domain, through the same checks: STOP opt-outs,
  unsubscribes and bounces, Sendblue's first-text rules (no links before the
  lead has replied) and the sending hours in Settings.
- **Visible.** Every send shows in the lead's Inbox thread with a dashed
  outline and "Automation: <name>". The page lists the last 25 steps with
  why anything was skipped.

## Call reminders

Starts when a call is booked. Standard steps (editable):

| Step | When | Channel |
|---|---|---|
| "You're booked" with the meeting link | When booked | Email |
| Reminder, "Reply C to confirm" | 1 day before | Text |
| See you in an hour | 1 hour before | Text |

- A reply of C / confirm / yes marks the call confirmed, the same as a rep
  marking it, and sends the same call-confirmed alert.
- Cancelled or no-longer-booked calls stop. A moved call's unsent steps
  follow the new time.
- Calls booked before the automation was turned on get the texts but not the
  booking email.
- Grace for a late step: 2 hours for the booking email; a quarter of the lead
  time (5 to 60 minutes) for a before-the-call step.

Fields: `{first_name}`, `{full_name}`, `{business_name}`, `{closer_name}`,
`{call_day}`, `{call_time}` (both need the business time zone in Settings),
`{call_link}`, `{booking_link}`.

## Applied, not booked

Starts when a full application comes in (partial applications don't count).
Standard steps: an email with your booking link an hour later, a text two
hours later asking if they want the link (Sendblue won't carry a link in a
first text), and a second email a day later.

- Stops when they book a call or reply to anything.
- Texts are skipped if someone on the team already reached out (a claim
  worked, a text or a dial). Emails still go.
- Needs your booking link in Settings (Scheduling); without it the email
  steps are skipped and the card says so.

## Payment failed

Starts when a payment fails. Standard steps: an email right away with the
amount, then a text a day later.

- Stops when they pay (a later successful payment from the same client).
- One sequence per failure episode: retries that fail while a sequence is
  running don't start another one. Next month's failure does.
- Needs the payment to lead back to a lead (the client's lead, or a lead with
  the buyer's email). A buyer who was never a lead gets nothing.

## Welcome

Starts on a new client's first successful payment. Standard steps: a welcome
email, then a text ten minutes later. Once per client; their later payments,
and clients who paid before it was turned on, get nothing. Same lead
requirement as Payment failed.

## No-show

Starts when a closer marks a call "No Show", from the post-call form or "Log
a sales call" on the Closer page. Standard steps: a text ten minutes later
offering a new time, an email with the booking link a day later, and a last
text three days later. The texts offer to send the link rather than include
it, because of Sendblue's no-links-before-a-reply rule.

- Stops when they book again (any later call for them that isn't another
  no-show record or a cancelled booking) or reply.
- Texts are skipped if someone on the team texted, emailed or dialed them
  after the no-show; the email still goes.
- One sequence at a time per person: a no-show logged twice (both forms), or
  a second no-show while the first sequence is running, doesn't start another.
- Nothing for a no-show marked more than two days after the call ("we missed
  you" reads wrong by then), or one the closer changes from "No Show".
- The post-call form often records only the lead's email; the lead is found
  by id or by that email. Someone who was never a lead gets nothing.

Fields `{amount}` and `{offer_name}` exist in Payment failed and Welcome only,
`{closer_name}` in Call reminders and No-show; `{booking_link}` everywhere.

## Message templates

Saved texts and emails managers write on the same page. In the Inbox reply
box, **Templates** inserts one filled in for that lead (their name, their
next booked call). Anything it can't fill stays as `{field}` and the rep is
told to fill it in before sending.

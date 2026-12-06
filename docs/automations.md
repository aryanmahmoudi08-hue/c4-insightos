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
`{call_link}`.

## Message templates

Saved texts and emails managers write on the same page. In the Inbox reply
box, **Templates** inserts one filled in for that lead (their name, their
next booked call). Anything it can't fill stays as `{field}` and the rep is
told to fill it in before sending.

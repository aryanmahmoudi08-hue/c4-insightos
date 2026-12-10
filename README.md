# Ascend OS

The operating system Ascend Capital runs its clients' high-ticket coaching
businesses on: leads, sales calls, payments, content and fulfilment in one
place, per client workspace. If cash moves, content performs, or a lead
breathes, it gets tracked, and every number on screen comes from a real
source or says "Not tracked".

> This repo began as one large Lovable prompt. That prompt is kept, word for
> word, in [`docs/original-lovable-prompt.md`](docs/original-lovable-prompt.md).
> It describes the original ask, not what's built.

## What's in it

| Area | Pages |
| --- | --- |
| Overview | Home (what needs you today), Main Hub (cash vs revenue, pace, KPIs) |
| Sales | Leads, CRM pipelines, Link builder, SMS Blasts, EOD Reports |
| Reps | DM Setter, Inbound Dialer, Closer (call reports, objections, leaderboards) |
| Team | Team Members, Team Calendars, Hiring |
| Mentees | Onboarding, Results, Client DNA |
| Payments | Verified payment ledger, rep credit, submissions, refunds and disputes |
| Content | Content Command Center (main hub, cash & leads, a section per channel), Content Calendar |
| Analytics | Traffic, Attribution, VSL Analytics, Webinar Analytics, Weekly Report |
| System | Integrations, Event Bus, Settings, Access Control, Pages & cards |

Every page is customizable: hide or reorder cards, add your own charts and
tables (Customize, top bar).

## Workspaces

Each client business is its own workspace. All data is scoped to one, and a
person can belong to several (Ascend's operators own every client workspace
they set up). Access is by request and admin approval only. Files (win
proof, résumés, CopyOS images, icons) live in a folder per workspace and
are locked to its members.

## Connecting sources

Integrations is where each workspace connects its own accounts: Whop,
Commas, Stripe, PayPal, Wise, Calendly, Typeform, WebinarJam, Close,
Discord, Zapier and Meta Ads. Each connection shows when it last received
something and, if a provider's last attempt was refused, why.

Some features need keys on the server, not per workspace. Without them they
show "not set up" rather than failing:

| Feature | Server keys |
| --- | --- |
| AI insights, coaching, generation (Claude) | `ANTHROPIC_API_KEY` |
| Browser calling | `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_API_KEY_SID`, `TWILIO_API_KEY_SECRET`, `TWILIO_TWIML_APP_SID`, `TWILIO_WEBHOOK_BASE_URL` |
| Texting and SMS blasts | `SENDBLUE_API_KEY_ID`, `SENDBLUE_API_SECRET`, `SENDBLUE_WEBHOOK_SECRET` |
| Email from the Inbox, replies, mentee reminders (Resend) | `RESEND_API_KEY`, `RESEND_WEBHOOK_SECRET` (and `APP_URL` for unsubscribe links) |
| Kit activity on lead threads | none on the server beyond `APP_URL`; each workspace pastes its own Kit v4 API key on Integrations (see `docs/kit.md`) |
| Meta Ads spend | `META_APP_ID`, `META_APP_SECRET` |
| Google sign-in / calendar | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` |

Always required: `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY`,
`SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_PROJECT_ID`, and their `VITE_`
copies for the browser.

## Running it

```sh
npm install
npm run dev                         # http://localhost:8080
npm run test                        # unit tests
npm run test:integration:local      # against a throwaway local Supabase (Docker)
npm run lint
```

Stack: TanStack Start (React 19) + Supabase (Postgres, Auth, Storage) +
Tailwind v4 + shadcn/ui, deployed to Vercel. See
[`CLAUDE.md`](CLAUDE.md) for architecture and conventions, and
[`docs/ascendos-deploy-runbook.md`](docs/ascendos-deploy-runbook.md) for
deploying.

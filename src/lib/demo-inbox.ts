/**
 * Mock Data for the Inbox: a handful of made-up leads in every state the Inbox
 * shows (new in the pool, held by a rep, run out, yours, a teammate's, a DM
 * lead), each with a believable thread.
 *
 * Like the other fixtures (see `demo-fixtures.ts`), nothing here touches the
 * database. Claim states come from the real `claimState`, journeys from the
 * real `buildLeadJourney`, and previews follow the same rule the server uses,
 * so the page renders exactly what real rows would. Times are relative to
 * `now`, so "3 minutes ago" is always 3 minutes ago.
 */
import type { ConvMessage } from "./conversation";
import type { ConversationResult, InboxRow, InboxView } from "./conversation.server";
import { buildLeadJourney, type JourneyInput } from "./lead-journey";
import { CLAIM_WINDOW_MS, POOL_DAYS, claimState, ownerOf, type ClaimLead } from "./lead-claims";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Demo lead ids all start with this, so nothing mistakes one for a real lead. */
export const DEMO_LEAD_PREFIX = "demo-lead-";
export const isDemoLeadId = (id: string) => id.startsWith(DEMO_LEAD_PREFIX);

const SAM = { id: "demo-rep-sam", name: "Sam Rivera (Demo)" };
const JORDAN = { id: "demo-rep-jordan", name: "Jordan Blake (Demo)" };
const MARCUS = "Marcus Webb (Demo)";

type DemoLead = {
  key: string;
  name: string;
  phone: string;
  email: string | null;
  status: string;
  claim: ClaimLead;
  journey: Omit<JourneyInput, "lead"> & { lead: Omit<JourneyInput["lead"], "created_at"> };
  createdAt: string;
  messages: ConvMessage[];
  unread: number;
  optedOut?: boolean;
  /** On a call with you (the "mine" view includes these). */
  onYourCall?: boolean;
};

export type DemoInbox = {
  rows: (view: InboxView) => InboxRow[];
  conversation: (leadId: string) => ConversationResult | null;
};

export function buildDemoInbox(
  me: { id: string; name: string },
  now: Date = new Date(),
): DemoInbox {
  const at = (msAgo: number) => new Date(now.getTime() - msAgo).toISOString();
  const ahead = (ms: number) => new Date(now.getTime() + ms).toISOString();
  let n = 0;
  const text = (
    msAgo: number,
    direction: "inbound" | "outbound",
    body: string,
    extra: Partial<Extract<ConvMessage, { kind: "text" }>> = {},
  ): ConvMessage => ({
    kind: "text",
    id: `demo-msg-${++n}`,
    at: at(msAgo),
    direction,
    body,
    status: direction === "inbound" ? "received" : "delivered",
    service: "iMessage",
    author: direction === "outbound" ? me.name : null,
    blast: null,
    automation: null,
    ...extra,
  });
  const email = (
    msAgo: number,
    direction: "inbound" | "outbound",
    subject: string,
    body: string,
    extra: Partial<Extract<ConvMessage, { kind: "email" }>> = {},
  ): ConvMessage => ({
    kind: "email",
    id: `demo-msg-${++n}`,
    at: at(msAgo),
    direction,
    subject,
    body,
    status: direction === "inbound" ? "received" : "delivered",
    error: null,
    author: direction === "outbound" ? me.name : null,
    automation: null,
    ...extra,
  });
  const note = (msAgo: number, author: string, body: string): ConvMessage => ({
    kind: "note",
    id: `demo-msg-${++n}`,
    at: at(msAgo),
    body,
    author,
  });
  const call = (
    msAgo: number,
    author: string,
    status: string,
    durationSeconds: number | null,
    disposition: string | null,
    notes: string | null = null,
  ): ConvMessage => ({
    kind: "call",
    id: `demo-msg-${++n}`,
    at: at(msAgo),
    direction: "outbound",
    status,
    durationSeconds,
    disposition,
    notes,
    author,
    recordingIds: [],
  });

  const unclaimed: ClaimLead = {
    claimed_by: null,
    claimed_at: null,
    claim_worked_at: null,
    dm_owned_via: null,
    assigned_setter_id: null,
  };
  const ownedBy = (userId: string, claimedAgo: number): ClaimLead => ({
    ...unclaimed,
    claimed_by: userId,
    claimed_at: at(claimedAgo),
    claim_worked_at: at(claimedAgo - 2 * MIN),
  });

  const leads: DemoLead[] = [
    {
      key: "chris",
      name: "Chris Okafor",
      phone: "+14045550111",
      email: "chris.okafor@example.com",
      status: "new",
      createdAt: at(3 * MIN),
      claim: unclaimed,
      journey: {
        lead: {
          source_platform: "instagram",
          application_data: { revenue: "$5–10k/mo", goal: "Hire my first closer" },
        },
      },
      messages: [],
      unread: 0,
    },
    {
      key: "priya",
      name: "Priya Shah",
      phone: "+14045550122",
      email: "priya.shah@example.com",
      status: "new",
      createdAt: at(9 * MIN),
      // Sam claimed it 2 minutes ago and hasn't reached out yet.
      claim: { ...unclaimed, claimed_by: SAM.id, claimed_at: at(2 * MIN) },
      journey: {
        lead: { source_platform: "youtube", application_data: { revenue: "$15–30k/mo" } },
      },
      messages: [],
      unread: 0,
    },
    {
      key: "tom",
      name: "Tom Becker",
      phone: "+14045550133",
      email: null,
      status: "new",
      createdAt: at(40 * MIN),
      // Sam's 5 minutes ran out, so anyone can take it.
      claim: { ...unclaimed, claimed_by: SAM.id, claimed_at: at(CLAIM_WINDOW_MS + 20 * MIN) },
      journey: {
        lead: { source_platform: "facebook", application_data: { revenue: "Under $5k/mo" } },
      },
      messages: [],
      unread: 0,
    },
    {
      key: "maya",
      name: "Maya Lopez",
      phone: "+14045550155",
      email: "maya@lopezcoaching.example",
      status: "booked",
      createdAt: at(2 * DAY + 3 * HOUR),
      claim: ownedBy(me.id, 2 * DAY + 2 * HOUR),
      journey: {
        lead: { source_platform: "instagram", application_data: { revenue: "$10–15k/mo" } },
        events: [{ event_type: "precall_video_watched", occurred_at: at(20 * HOUR) }],
        calls: [
          {
            id: "demo-call-maya",
            created_at: at(2 * DAY),
            scheduled_for: ahead(22 * HOUR),
            status: "booked",
            showed: null,
            closed: null,
            cancelled: false,
            closer_name: MARCUS,
          },
        ],
      },
      messages: [
        text(
          2 * DAY + 2 * HOUR - 2 * MIN,
          "outbound",
          "Hey Maya! Saw your application come through. What made you apply now?",
        ),
        text(
          2 * DAY + 2 * HOUR - 9 * MIN,
          "inbound",
          "I keep hitting 12k and then dropping back. Want it to be consistent",
        ),
        text(
          2 * DAY + 2 * HOUR - 12 * MIN,
          "outbound",
          "That's exactly what Marcus maps out on the call. Want me to send you his calendar?",
        ),
        text(2 * DAY + 2 * HOUR - 15 * MIN, "inbound", "yes please"),
        text(
          2 * DAY + 2 * HOUR - 16 * MIN,
          "outbound",
          "Here you go: calendly.com/demo-marcus/strategy",
        ),
        text(
          3 * HOUR,
          "outbound",
          "Hi Maya, your call with Marcus is tomorrow. Reply C to confirm you'll be there.",
          { automation: "Call reminders", author: null },
        ),
        text(2 * HOUR + 50 * MIN, "inbound", "C"),
        text(2 * HOUR + 49 * MIN, "outbound", "You're confirmed. Talk tomorrow!", {
          automation: "Call reminders",
          author: null,
        }),
      ],
      unread: 0,
      onYourCall: false,
    },
    {
      key: "dana",
      name: "Dana Reed",
      phone: "+14045550182",
      email: "dana@reedfitness.example",
      status: "closed",
      createdAt: at(11 * DAY),
      claim: ownedBy(me.id, 11 * DAY - 10 * MIN),
      journey: {
        lead: {
          source_platform: "instagram",
          application_data: { revenue: "$8–15k/mo", hidden: { utm_source: "instagram" } },
        },
        events: [{ event_type: "registered", occurred_at: at(10 * DAY + 4 * HOUR) }],
        calls: [
          {
            id: "demo-call-dana",
            created_at: at(10 * DAY),
            scheduled_for: at(8 * DAY),
            status: "closed",
            showed: true,
            closed: true,
            cancelled: false,
            closer_name: MARCUS,
            contract_value_cents: 600_000,
            cash_collected_cents: 300_000,
          },
        ],
        client: {
          contract_value_cents: 600_000,
          invested_to_date_cents: 300_000,
          installments_remaining: 1,
          installment_amount_cents: 300_000,
          expected_next_payment_date: ahead(22 * DAY),
          payment_plan: "2 payments",
          offer_name: "Accelerator",
          start_date: at(8 * DAY),
        },
        payments: [
          {
            collected_at: at(8 * DAY - HOUR),
            created_at: at(8 * DAY - HOUR),
            amount_cents: 300_000,
            status: "succeeded",
            processor: "whop",
            payment_type: "installment",
          },
        ],
      },
      messages: [
        text(
          11 * DAY - 12 * MIN,
          "outbound",
          "Hey Dana! Saw your application come through. What made you apply now?",
          { status: "read" },
        ),
        text(
          11 * DAY - 30 * MIN,
          "inbound",
          "honestly I'm stuck around 10k a month and doing everything myself",
        ),
        call(
          11 * DAY - 40 * MIN,
          me.name,
          "completed",
          7 * 60 + 42,
          "Qualified, booked with Marcus",
        ),
        text(10 * DAY - 5 * MIN, "inbound", "booked for thursday!"),
        note(9 * DAY, MARCUS, "Wants to hire a coach for her trainers by Q2. Spouse is on board."),
        email(
          8 * DAY - 2 * HOUR,
          "outbound",
          "Welcome to the Accelerator",
          "Hi Dana,\n\nWelcome in! Your onboarding call link and first steps are below. Reply here with any questions.",
          { automation: "Welcome", author: null },
        ),
        email(
          8 * DAY - 5 * HOUR,
          "inbound",
          "Re: Welcome to the Accelerator",
          "Thank you! Booked my onboarding for Monday.",
        ),
        text(
          20 * HOUR,
          "inbound",
          "Excited to get started. When does the first group call happen?",
        ),
      ],
      unread: 1,
    },
    {
      key: "jamal",
      name: "Jamal Price",
      phone: "+14045550166",
      email: "jamal.price@example.com",
      status: "no_show",
      createdAt: at(5 * DAY),
      claim: ownedBy(SAM.id, 5 * DAY - 5 * MIN),
      journey: {
        lead: { source_platform: "tiktok", application_data: { revenue: "$3–5k/mo" } },
        calls: [
          {
            id: "demo-call-jamal",
            created_at: at(4 * DAY),
            scheduled_for: at(DAY + 2 * HOUR),
            status: "no_show",
            showed: false,
            closed: false,
            cancelled: false,
            closer_name: MARCUS,
          },
        ],
      },
      messages: [
        text(
          5 * DAY - 6 * MIN,
          "outbound",
          "Hey Jamal, it's Sam. Got your application, got a sec to chat?",
          {
            author: SAM.name,
          },
        ),
        text(5 * DAY - 20 * MIN, "inbound", "yeah what's up"),
        call(5 * DAY - 25 * MIN, SAM.name, "completed", 4 * 60 + 5, "Booked with Marcus"),
        text(
          DAY + 2 * HOUR - 10 * MIN,
          "outbound",
          "Hey Jamal, we missed you on the call today. Want to pick another time?",
          { automation: "No-show", author: null },
        ),
        call(DAY, SAM.name, "no_answer", null, null),
        text(30 * MIN, "inbound", "sorry something came up at work, can we do friday?"),
      ],
      unread: 1,
    },
    {
      key: "ellie",
      name: "Ellie Novak",
      phone: "+14045550177",
      email: "ellie@novakstudio.example",
      status: "contacted",
      createdAt: at(3 * DAY),
      claim: ownedBy(me.id, 3 * DAY - 4 * MIN),
      optedOut: true,
      journey: {
        lead: { source_platform: "youtube", application_data: { revenue: "$20k+/mo" } },
        linkClicks: [{ clicked_at: at(2 * DAY), label: "Case study: 30k months" }],
      },
      messages: [
        text(
          3 * DAY - 6 * MIN,
          "outbound",
          "Hi Ellie! Thanks for applying. Is now a good time to text?",
        ),
        text(3 * DAY - 40 * MIN, "inbound", "STOP"),
        email(
          2 * DAY + 3 * HOUR,
          "outbound",
          "Your application",
          "Hi Ellie,\n\nNo more texts, promise. Here's the case study you asked about, and a link to book a call if it fits.",
        ),
        email(
          2 * DAY,
          "inbound",
          "Re: Your application",
          "Email is much better for me, thanks. Reading this tonight.",
        ),
      ],
      unread: 0,
    },
    {
      key: "alex",
      name: "Alex Moreno",
      phone: "+14045550144",
      email: null,
      status: "contacted",
      createdAt: at(HOUR),
      claim: {
        ...unclaimed,
        dm_owned_via: "link",
        dm_setter_name: JORDAN.name,
        assigned_setter_id: JORDAN.id,
      },
      journey: { lead: { source_platform: "instagram" }, repName: JORDAN.name },
      messages: [],
      unread: 0,
    },
  ];

  const names = new Map([
    [me.id, me.name],
    [SAM.id, SAM.name],
    [JORDAN.id, JORDAN.name],
  ]);
  const idOf = (l: DemoLead) => `${DEMO_LEAD_PREFIX}${l.key}`;
  const claimOf = (l: DemoLead) => {
    const c = claimState(l.claim, now);
    const owner = ownerOf(c);
    return { ...c, ownerName: (owner && names.get(owner)) ?? l.claim.dm_setter_name ?? null };
  };
  // Like the server: the preview and "last" time come from texts and emails
  // (the message threads), not from calls or team notes.
  const latest = (l: DemoLead) =>
    l.messages
      .filter(
        (m): m is Extract<ConvMessage, { kind: "text" | "email" }> =>
          m.kind === "text" || m.kind === "email",
      )
      .sort((a, b) => b.at.localeCompare(a.at))[0];

  const row = (l: DemoLead): InboxRow => {
    const last = latest(l);
    const preview = !last
      ? null
      : `${last.direction === "outbound" ? "You: " : ""}${
          last.kind === "email" && last.subject ? `${last.subject} · ` : ""
        }${last.body ?? ""}`;
    return {
      leadId: idOf(l),
      name: l.name,
      status: l.status,
      createdAt: l.createdAt,
      lastAt: last?.at ?? l.claim.claim_worked_at ?? l.claim.claimed_at ?? l.createdAt,
      preview,
      unread: l.unread,
      claim: claimOf(l),
      booked: !!l.journey.calls?.length,
    };
  };

  const poolSince = now.getTime() - POOL_DAYS * DAY;
  const inView = (l: DemoLead, view: InboxView) => {
    if (view === "new")
      return (
        !l.claim.dm_owned_via &&
        !l.claim.assigned_setter_id &&
        new Date(l.createdAt).getTime() >= poolSince &&
        (!l.claim.claimed_by || !l.claim.claim_worked_at)
      );
    if (view === "mine")
      return l.claim.claimed_by === me.id || l.claim.assigned_setter_id === me.id || !!l.onYourCall;
    return l.messages.length > 0;
  };

  return {
    rows: (view) =>
      leads
        .filter((l) => inView(l, view))
        .map(row)
        .sort((a, b) =>
          view === "new"
            ? b.createdAt.localeCompare(a.createdAt)
            : b.lastAt.localeCompare(a.lastAt),
        ),
    conversation: (leadId) => {
      const l = leads.find((x) => idOf(x) === leadId);
      if (!l) return null;
      const claim = claimOf(l);
      const open = claim.state === "open" || claim.state === "expired";
      const yours = claim.state !== "open" && claim.state !== "dm" && claim.userId === me.id;
      const journey = buildLeadJourney({
        ...l.journey,
        lead: { ...l.journey.lead, created_at: l.createdAt },
      });
      const messages = [...l.messages].sort((a, b) => a.at.localeCompare(b.at));
      const lastEmail = [...messages].reverse().find((m) => m.kind === "email");
      return {
        lead: {
          id: leadId,
          name: l.name,
          phone: l.phone,
          email: l.email,
          status: l.status,
          stage: null,
        },
        claim,
        access: {
          canView: true,
          canMessage: open || yours,
          claimsOnContact: open,
          reason:
            open || yours
              ? null
              : claim.state === "dm"
                ? "This is a DM setter's lead."
                : `${claim.ownerName ?? "Another rep"} has this lead.`,
        },
        thread: {
          steps: journey.steps,
          summary: journey.summary,
          messages,
          hasReplied: messages.some((m) => m.kind === "text" && m.direction === "inbound"),
          optedOut: !!l.optedOut,
          emailBlocked: null,
          lastSubject: lastEmail?.kind === "email" ? lastEmail.subject : null,
        },
      };
    },
  };
}

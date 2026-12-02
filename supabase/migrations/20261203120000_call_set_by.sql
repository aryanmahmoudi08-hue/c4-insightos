-- "Who set this call?" on the closer's call report.
--
-- The closer picks the DM setter or dialer who set the call, or says the lead
-- booked themselves. Every payment from that lead (matched by email) is then
-- credited to that setter — the first thing rep credit checks after a name
-- typed on the payment itself (src/lib/rep-credit.ts).

alter table public.calls
  add column if not exists setter_member_id uuid
    references public.team_members (id) on delete set null,
  add column if not exists self_booked boolean not null default false;

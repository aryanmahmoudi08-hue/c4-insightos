-- Who sold a payment: the closer and the setter, from the team roster
-- (team_members — the same list the call and EOD forms pick from). Set when
-- a payment is logged by hand; null on processor payments, whose reps are
-- still read off the buyer's latest call. A roster row that's deleted
-- leaves the payment in place with the rep cleared.
alter table public.payments
  add column if not exists closer_member_id uuid
    references public.team_members(id) on delete set null,
  add column if not exists setter_member_id uuid
    references public.team_members(id) on delete set null;

create index if not exists payments_closer_member_idx
  on public.payments (org_id, closer_member_id) where closer_member_id is not null;
create index if not exists payments_setter_member_idx
  on public.payments (org_id, setter_member_id) where setter_member_id is not null;

-- Claiming new leads.
--
-- A new opt-in lead sits in a pool every setter and dialer can see. The first
-- rep to claim it (or to text or dial it) gets it, and then has five minutes
-- to actually reach out from Ascend OS: a dial from the dialer or a text from
-- the Inbox. If they don't, anyone else may claim it. Once they have reached
-- out, the lead is theirs. DM leads are never in the pool: they already belong
-- to the setter whose link or claim brought them in.
--
-- The rules live in src/lib/lead-claims.ts; the writes in
-- src/lib/lead-claims.server.ts (service role only). This migration adds:
--   leads.claimed_by / claimed_at / claim_worked_at  who holds the lead now
--   lead_claims                                      every claim and how it ended
-- and a trigger so a signed-in user can't set the claim columns by hand.

alter table public.leads
  add column if not exists claimed_by uuid references auth.users(id) on delete set null,
  add column if not exists claimed_at timestamptz,
  add column if not exists claim_worked_at timestamptz;

create index if not exists leads_org_claimed_by_idx on public.leads (org_id, claimed_by);

create table if not exists public.lead_claims (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  lead_id uuid not null references public.leads(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  claimed_at timestamptz not null default now(),
  -- When they first reached out, and how. Null = never did.
  worked_at timestamptz,
  worked_via text check (worked_via in ('call', 'text', 'email')),
  -- Open while ended_at is null.
  ended_at timestamptz,
  outcome text check (outcome in ('worked', 'expired', 'released', 'reassigned')),
  -- A manager handing the lead over, rather than a rep claiming it.
  assigned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists lead_claims_org_user_idx on public.lead_claims (org_id, user_id, claimed_at desc);
create index if not exists lead_claims_lead_idx on public.lead_claims (lead_id, claimed_at desc);

alter table public.lead_claims enable row level security;

drop policy if exists "lead_claims_select_members" on public.lead_claims;
create policy "lead_claims_select_members" on public.lead_claims
  for select to authenticated
  using (public.is_org_member(auth.uid(), org_id));
-- No insert/update/delete policies: only the server (service role) writes claims.

-- The claim columns are written by the server only. The leads table is
-- otherwise editable by reps (stage, notes, tags), so without this anyone could
-- give themselves a lead from the browser.
create or replace function public.leads_guard_claim_columns()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and (
       new.claimed_by is distinct from old.claimed_by
    or new.claimed_at is distinct from old.claimed_at
    or new.claim_worked_at is distinct from old.claim_worked_at
  ) then
    raise exception 'Lead claims can only be changed through Ascend OS.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists leads_guard_claim_columns on public.leads;
create trigger leads_guard_claim_columns
  before update on public.leads
  for each row execute function public.leads_guard_claim_columns();

-- Same for a lead created with a claim already on it.
create or replace function public.leads_guard_claim_columns_insert()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') and (
       new.claimed_by is not null or new.claimed_at is not null or new.claim_worked_at is not null
  ) then
    raise exception 'Lead claims can only be changed through Ascend OS.'
      using errcode = '42501';
  end if;
  return new;
end;
$$;

drop trigger if exists leads_guard_claim_columns_insert on public.leads;
create trigger leads_guard_claim_columns_insert
  before insert on public.leads
  for each row execute function public.leads_guard_claim_columns_insert();

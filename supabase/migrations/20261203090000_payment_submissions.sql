-- Payments a rep submits for approval. A closer who took a Zelle, wire or
-- e-Transfer can't write to the ledger; they submit it here with a
-- reference, and someone with edit access to Payments approves it (which
-- logs it as a real payment, through the same path as "Log payment") or
-- rejects it with a reason. Nothing here counts as cash until approved.
create table if not exists public.payment_submissions (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  submitted_by uuid not null references auth.users(id) on delete cascade,
  client_id uuid not null references public.clients(id) on delete cascade,
  -- As the buyer paid it; converted to USD when approved.
  amount_cents bigint not null check (amount_cents > 0),
  currency text not null default 'USD' check (currency in ('USD', 'CAD', 'EUR', 'GBP')),
  collected_on date not null,
  processor text not null,
  payment_type text,
  reference text,
  note text,
  closer_member_id uuid references public.team_members(id) on delete set null,
  setter_member_id uuid references public.team_members(id) on delete set null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by uuid references auth.users(id) on delete set null,
  reviewed_at timestamptz,
  reject_reason text,
  -- The ledger row an approval created.
  payment_id uuid references public.payments(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists payment_submissions_org_status_idx
  on public.payment_submissions (org_id, status, created_at desc);

alter table public.payment_submissions enable row level security;

-- Members can see their workspace's submissions (a rep sees whether theirs
-- was approved). Every write goes through the server functions, which
-- check membership and Payments edit access, so there is no write policy.
drop policy if exists "members read payment submissions" on public.payment_submissions;
create policy "members read payment submissions" on public.payment_submissions
  for select to authenticated using (public.is_org_member(auth.uid(), org_id));

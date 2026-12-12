-- "I'm on it" on the Live activity panel.
--
-- When a payment fails, a call is cancelled or a new lead is waiting, one
-- person says they've got it, and everyone else sees who. Nobody doubles up,
-- and nothing is left because everyone assumed someone else had it.
--
-- item_key is the feed item's id: an events.id, or "lead-<leads.id>" for an
-- opt-in. One person holds an item at a time.

create table if not exists public.activity_handles (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  item_key text not null check (char_length(item_key) between 1 and 80),
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (org_id, item_key)
);

create index if not exists activity_handles_org_created
  on public.activity_handles (org_id, created_at desc);

alter table public.activity_handles enable row level security;

drop policy if exists "members read activity handles" on public.activity_handles;
create policy "members read activity handles" on public.activity_handles
  for select to authenticated
  using (public.is_org_member(auth.uid(), org_id));

-- You can only say *you're* on it, in a workspace you belong to.
drop policy if exists "members take activity items" on public.activity_handles;
create policy "members take activity items" on public.activity_handles
  for insert to authenticated
  with check (user_id = auth.uid() and public.is_org_member(auth.uid(), org_id));

-- Let go of your own; managers can clear anyone's (someone left it).
drop policy if exists "release activity items" on public.activity_handles;
create policy "release activity items" on public.activity_handles
  for delete to authenticated
  using (
    user_id = auth.uid()
    or public.has_org_role(
      auth.uid(),
      org_id,
      array['owner', 'admin', 'sales_manager', 'growth_ops']::public.app_role[]
    )
  );

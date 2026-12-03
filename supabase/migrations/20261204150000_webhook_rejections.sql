-- When a provider (Calendly, Typeform, Whop, Stripe, ...) sends us something
-- and we refuse it — bad signature, malformed body, a crash — nothing was
-- recorded anywhere: Vercel's plan keeps no request logs, and only accepted
-- events reach raw_payloads. So a broken webhook looked exactly like a quiet
-- one.
--
-- This keeps one row per connection + reason, with how many times and when,
-- so the Integrations page can say "last attempt rejected: invalid
-- signature". The request body is never stored. Only refusals aimed at a
-- real connection are kept (one row per reason), so junk traffic can't grow
-- the table.

create table if not exists public.webhook_rejections (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  connection_id uuid not null references public.connector_connections(id) on delete cascade,
  connector_id text not null,
  status integer not null,
  reason text not null,
  count integer not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  unique (connection_id, status, reason)
);

create index if not exists webhook_rejections_org_idx
  on public.webhook_rejections (org_id, last_seen desc);

alter table public.webhook_rejections enable row level security;

drop policy if exists "admins read webhook rejections" on public.webhook_rejections;
create policy "admins read webhook rejections" on public.webhook_rejections
  for select to authenticated
  using (public.has_org_role(auth.uid(), org_id, array['owner', 'admin']::public.app_role[]));

-- Called by the webhook routes (service role) when they refuse a request.
-- Does nothing for an id that isn't a connection of that provider.
create or replace function public.record_webhook_rejection(
  _connection_id uuid,
  _connector_id text,
  _status integer,
  _reason text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  _org uuid;
  _why text := left(coalesce(nullif(trim(_reason), ''), 'HTTP ' || _status), 200);
begin
  select org_id into _org
    from public.connector_connections
   where id = _connection_id and connector_id = _connector_id;
  if _org is null then
    return;
  end if;
  insert into public.webhook_rejections (org_id, connection_id, connector_id, status, reason)
  values (_org, _connection_id, _connector_id, _status, _why)
  on conflict (connection_id, status, reason) do update
    set count = public.webhook_rejections.count + 1,
        last_seen = now();
end;
$$;

revoke all on function public.record_webhook_rejection(uuid, text, integer, text)
  from public, anon, authenticated;
grant execute on function public.record_webhook_rejection(uuid, text, integer, text)
  to service_role;

-- Per connection: when we last accepted something, and the latest refusal.
-- Owners and admins of the workspace only.
create or replace function public.webhook_health(_org_id uuid)
returns table (
  connector_id text,
  last_received_at timestamptz,
  last_rejected_at timestamptz,
  last_rejected_status integer,
  last_rejected_reason text,
  rejected_count bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.has_org_role(auth.uid(), _org_id, array['owner', 'admin']::public.app_role[]) then
    raise exception 'Only owners and admins can see webhook health';
  end if;
  return query
  select c.connector_id,
         (select max(r.received_at) from public.raw_payloads r where r.connection_id = c.id),
         latest.last_seen,
         latest.status,
         latest.reason,
         (select coalesce(sum(w.count), 0) from public.webhook_rejections w where w.connection_id = c.id)
    from public.connector_connections c
    left join lateral (
      select w.last_seen, w.status, w.reason
        from public.webhook_rejections w
       where w.connection_id = c.id
       order by w.last_seen desc
       limit 1
    ) latest on true
   where c.org_id = _org_id;
end;
$$;

revoke all on function public.webhook_health(uuid) from public, anon;
grant execute on function public.webhook_health(uuid) to authenticated, service_role;

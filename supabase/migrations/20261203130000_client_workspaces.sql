-- New client workspaces, set up by the agency.
--
-- Self-service workspace creation was closed on purpose
-- (20260910090000_close_self_service_workspace_provisioning.sql). This adds
-- the one sanctioned way to start a new workspace: an owner or admin of an
-- operator workspace (Ascend Capital's own) creates it and names the email
-- of its first admin. When someone signs in with that exact, verified email
-- and has no workspace yet, they become that workspace's admin — once.
-- From there their team joins through the normal request-access approval.
--
-- Both tables are written only by the server (service role): there are no
-- insert/update policies, so no workspace admin can mark their own workspace
-- as an operator or mint invites. Operator status lives in its own table for
-- exactly that reason — the organizations table is editable by each
-- workspace's own owners/admins ("owners update org").

create table if not exists public.operator_orgs (
  org_id uuid primary key references public.organizations (id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table public.operator_orgs enable row level security;

-- Ascend's own workspace is the operator. Matched by slug; a database
-- without it simply has no operator until one is added by hand.
insert into public.operator_orgs (org_id)
select id from public.organizations where slug = 'ascendos'
on conflict do nothing;

create table if not exists public.workspace_invites (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations (id) on delete cascade,
  email text not null check (email = lower(btrim(email)) and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role public.app_role not null default 'admin',
  created_by uuid references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  claimed_by uuid references auth.users (id) on delete set null,
  claimed_at timestamptz,
  revoked_at timestamptz
);
alter table public.workspace_invites enable row level security;

-- One open invite per email, so a sign-in can't be ambiguous.
create unique index if not exists workspace_invites_open_email_idx
  on public.workspace_invites (email)
  where claimed_at is null and revoked_at is null;
create index if not exists workspace_invites_org_idx
  on public.workspace_invites (org_id, created_at desc);

-- Deleting a client workspace (Access Control → Client workspaces → Delete).
--
-- Most tables cascade from organizations, but some carry an org_id with no
-- foreign key (team_members, setter_activity, webinars, ...). Deleting only
-- the organization would leave their rows behind, so this clears every
-- public table with an org_id first, retrying in passes for tables that
-- reference one another, then deletes the organization itself. One
-- transaction: it all goes or none of it does.
--
-- Only the server calls this (service role), after checking the caller is
-- an Ascend operator, an owner of the workspace, and typed its name.

alter table public.access_audit_log drop constraint if exists access_audit_log_action_check;
alter table public.access_audit_log add constraint access_audit_log_action_check
  check (action = any (array[
    'membership_approved', 'membership_rejected', 'access_revoked', 'roles_changed',
    'workspace_deleted'
  ]));

create or replace function public.delete_workspace(_org_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t text;
  pending text[];
  blocked text[];
  progressed boolean;
begin
  if _org_id is null or not exists (select 1 from public.organizations where id = _org_id) then
    raise exception 'No such workspace';
  end if;
  if exists (select 1 from public.operator_orgs where org_id = _org_id) then
    raise exception 'Ascend''s own workspace can''t be deleted';
  end if;

  select coalesce(array_agg(c.table_name::text order by c.table_name), '{}')
    into pending
    from information_schema.columns c
    join information_schema.tables tb
      on tb.table_schema = c.table_schema and tb.table_name = c.table_name
   where c.table_schema = 'public'
     and c.column_name = 'org_id'
     and tb.table_type = 'BASE TABLE'
     and c.table_name <> 'organizations';

  loop
    blocked := '{}';
    progressed := false;
    foreach t in array pending loop
      begin
        execute format('delete from public.%I where org_id = $1', t) using _org_id;
        progressed := true;
      exception when foreign_key_violation then
        blocked := blocked || t;
      end;
    end loop;
    exit when cardinality(blocked) = 0;
    if not progressed then
      raise exception 'Could not clear % for this workspace', blocked;
    end if;
    pending := blocked;
  end loop;

  delete from public.organizations where id = _org_id;
end;
$$;

revoke all on function public.delete_workspace(uuid) from public, anon, authenticated;
grant execute on function public.delete_workspace(uuid) to service_role;

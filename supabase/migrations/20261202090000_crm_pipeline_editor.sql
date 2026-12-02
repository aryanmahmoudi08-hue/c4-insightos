-- Editable CRM pipelines: rename, add, reorder and remove stages and
-- pipelines from the app.
--
-- Some stages are targets of automation, found until now by name:
--   Sales → Booked             a Calendly booking moves the lead here
--   Applications → Partial Submit   a Typeform partial lands here
-- Renaming either would silently stop that. So those pipelines and stages
-- get a permanent `system_key`; the code looks them up by key, the name is
-- free to change, and a stage with a key can't be removed.

alter table public.crm_pipelines
  add column if not exists system_key text;
alter table public.crm_pipeline_stages
  add column if not exists system_key text;

create unique index if not exists crm_pipelines_org_system_key_idx
  on public.crm_pipelines (org_id, system_key) where system_key is not null;
create unique index if not exists crm_pipeline_stages_pipeline_system_key_idx
  on public.crm_pipeline_stages (pipeline_id, system_key) where system_key is not null;

-- Backfill existing workspaces from the seeded names.
update public.crm_pipelines set system_key = 'applications'
 where system_key is null and lower(name) = 'applications';
update public.crm_pipelines set system_key = 'sales'
 where system_key is null and lower(name) = 'sales';
update public.crm_pipelines set system_key = 'cancelled'
 where system_key is null and lower(name) = 'cancelled calls';

update public.crm_pipeline_stages s set system_key = 'booked'
  from public.crm_pipelines p
 where s.pipeline_id = p.id and p.system_key = 'sales'
   and s.system_key is null and s.name = 'Booked';
update public.crm_pipeline_stages s set system_key = 'partial_submit'
  from public.crm_pipelines p
 where s.pipeline_id = p.id and p.system_key = 'applications'
   and s.system_key is null and s.name = 'Partial Submit';

-- New workspaces: seed_crm_board_for_org() inserts by name, so the same keys
-- are assigned as the rows go in.
create or replace function public.crm_assign_system_keys()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_pipeline_key text;
begin
  if new.system_key is not null then
    return new;
  end if;
  if tg_table_name = 'crm_pipelines' then
    new.system_key := case lower(new.name)
      when 'applications' then 'applications'
      when 'sales' then 'sales'
      when 'cancelled calls' then 'cancelled'
    end;
    if new.system_key is not null and exists (
      select 1 from public.crm_pipelines
       where org_id = new.org_id and system_key = new.system_key
    ) then
      new.system_key := null;
    end if;
  else
    select system_key into v_pipeline_key from public.crm_pipelines where id = new.pipeline_id;
    new.system_key := case
      when v_pipeline_key = 'sales' and new.name = 'Booked' then 'booked'
      when v_pipeline_key = 'applications' and new.name = 'Partial Submit' then 'partial_submit'
    end;
    if new.system_key is not null and exists (
      select 1 from public.crm_pipeline_stages
       where pipeline_id = new.pipeline_id and system_key = new.system_key
    ) then
      new.system_key := null;
    end if;
  end if;
  return new;
end $$;

drop trigger if exists crm_pipelines_system_key on public.crm_pipelines;
create trigger crm_pipelines_system_key
  before insert on public.crm_pipelines
  for each row execute function public.crm_assign_system_keys();

drop trigger if exists crm_pipeline_stages_system_key on public.crm_pipeline_stages;
create trigger crm_pipeline_stages_system_key
  before insert on public.crm_pipeline_stages
  for each row execute function public.crm_assign_system_keys();

-- Reorder a pipeline's stages in one step. (pipeline_id, position) is
-- unique, so moving positions one row at a time collides; this parks every
-- stage out of the way first, then writes the new order. Called by the
-- server (service role) after it has checked the caller may edit the CRM.
create or replace function public.reorder_crm_stages(p_pipeline_id uuid, p_stage_ids uuid[])
returns void
language plpgsql
set search_path = public
as $$
declare
  v_count int;
begin
  select count(*) into v_count
    from public.crm_pipeline_stages
   where pipeline_id = p_pipeline_id and id = any(p_stage_ids);
  if v_count <> coalesce(array_length(p_stage_ids, 1), 0) then
    raise exception 'stages do not all belong to this pipeline';
  end if;

  update public.crm_pipeline_stages
     set position = position + 100000
   where pipeline_id = p_pipeline_id;

  update public.crm_pipeline_stages s
     set position = o.ord, updated_at = now()
    from unnest(p_stage_ids) with ordinality as o(id, ord)
   where s.id = o.id;

  -- Anything not in the list (archived stages) goes after, in its old order.
  with rest as (
    select id, row_number() over (order by position) as rn
      from public.crm_pipeline_stages
     where pipeline_id = p_pipeline_id and not (id = any(p_stage_ids))
  )
  update public.crm_pipeline_stages s
     set position = coalesce(array_length(p_stage_ids, 1), 0) + rest.rn
    from rest
   where s.id = rest.id;
end $$;

revoke all on function public.reorder_crm_stages(uuid, uuid[]) from public, anon, authenticated;

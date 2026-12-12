-- Every new lead lands on the CRM board.
--
-- Until now nothing gave a new lead a stage. The board reads
-- `leads.crm_stage_id`; the one-off backfill (20261111120000) placed the
-- leads that existed then, Calendly bookings move a lead to Sales → Booked,
-- and a Typeform partial sat in Applications → Partial Submit — but finishing
-- the form *cleared* the stage, so every completed application vanished from
-- the board and only showed up in the "unsorted" count.
--
-- Nothing in Ascend OS decides whether an application is qualified, so a new
-- lead can't honestly be filed as Qualified or Unqualified. It goes to a new
-- first column, Applications → New Lead, for a person to sort.
--
--   1. Every Applications pipeline gets a "New Lead" stage (system_key
--      `new_lead`, so renaming it doesn't break anything), first in order.
--   2. A lead inserted with no stage is placed by trigger: a Typeform partial
--      in Partial Submit, anything else in New Lead. Covers every way a lead
--      arrives (Typeform, webhooks, added by hand), not just one code path.
--   3. Leads that have no stage today are placed by the same rules as the
--      first backfill, falling back to New Lead. Only ever fills a NULL.

-- 1. The stage, in every existing Applications pipeline ----------------------

-- New workspaces: the system-key trigger names the stage as it goes in.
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
      when v_pipeline_key = 'applications' and new.name = 'New Lead' then 'new_lead'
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

-- Existing workspaces. Position one before the current first stage, since
-- (pipeline_id, position) is unique and a workspace may have reordered.
insert into public.crm_pipeline_stages
  (org_id, pipeline_id, name, position, is_closed_won, is_closed_lost, board_segment, system_key)
select p.org_id, p.id, 'New Lead',
       coalesce((select min(s.position) from public.crm_pipeline_stages s where s.pipeline_id = p.id), 1) - 1,
       false, false, 'in_play', 'new_lead'
  from public.crm_pipelines p
 where p.system_key = 'applications'
   and not exists (
     select 1 from public.crm_pipeline_stages s
      where s.pipeline_id = p.id and (s.system_key = 'new_lead' or s.name = 'New Lead')
   );

-- A workspace that already had its own "New Lead" stage: adopt it.
update public.crm_pipeline_stages s
   set system_key = 'new_lead'
  from public.crm_pipelines p
 where s.pipeline_id = p.id
   and p.system_key = 'applications'
   and s.name = 'New Lead'
   and s.system_key is null
   and not exists (
     select 1 from public.crm_pipeline_stages k
      where k.pipeline_id = p.id and k.system_key = 'new_lead'
   );

-- New workspaces get it from the seeder.
create or replace function public.seed_crm_board_for_org(p_org uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_applications uuid;
  v_sales uuid;
  v_cancelled uuid;
begin
  insert into public.crm_pipelines (org_id, name, description, is_default)
  values
    (p_org, 'Applications', 'Before a call is booked — form submissions and qualification.', false),
    (p_org, 'Sales', 'From booked call through to the closer''s outcome.', true),
    (p_org, 'Cancelled calls', 'Calls that were booked and then did not happen.', false)
  on conflict (org_id, lower(name)) do nothing;

  select id into v_applications from public.crm_pipelines where org_id = p_org and lower(name) = 'applications';
  select id into v_sales        from public.crm_pipelines where org_id = p_org and lower(name) = 'sales';
  select id into v_cancelled    from public.crm_pipelines where org_id = p_org and lower(name) = 'cancelled calls';

  insert into public.crm_pipeline_stages
    (org_id, pipeline_id, name, position, is_closed_won, is_closed_lost, board_segment)
  values
    (p_org, v_applications, 'New Lead',                0, false, false, 'in_play'),
    (p_org, v_applications, 'Partial Submit',          1, false, false, 'in_play'),
    (p_org, v_applications, 'Unqualified Application', 2, false, true,  'closed_out'),
    (p_org, v_applications, 'Qualified Application',   3, false, false, 'in_play'),
    (p_org, v_applications, 'Follow-Up',               4, false, false, 'in_play'),
    (p_org, v_applications, 'Ghosted',                 5, false, false, 'closed_out'),
    (p_org, v_applications, 'DQ',                      6, false, true,  'closed_out')
  on conflict (pipeline_id, name) do nothing;

  insert into public.crm_pipeline_stages
    (org_id, pipeline_id, name, position, is_closed_won, is_closed_lost, board_segment)
  values
    (p_org, v_sales, 'Booked',                   1,  false, false, 'in_play'),
    (p_org, v_sales, 'Confirmed',                2,  false, false, 'in_play'),
    (p_org, v_sales, 'No Show',                  3,  false, false, 'in_play'),
    (p_org, v_sales, 'Follow Up (short term)',   4,  false, false, 'in_play'),
    (p_org, v_sales, 'Follow Up (long term)',    5,  false, false, 'in_play'),
    (p_org, v_sales, 'Deposit',                  6,  true,  false, 'partial'),
    (p_org, v_sales, 'Closed',                   7,  true,  false, 'closed_out'),
    (p_org, v_sales, 'No Close',                 8,  false, true,  'closed_out'),
    (p_org, v_sales, 'Bad Fit',                  9,  false, true,  'closed_out'),
    (p_org, v_sales, 'DQ',                      10,  false, true,  'closed_out'),
    (p_org, v_sales, 'IGNORE',                  11,  false, true,  'closed_out')
  on conflict (pipeline_id, name) do nothing;

  insert into public.crm_pipeline_stages
    (org_id, pipeline_id, name, position, is_closed_won, is_closed_lost, board_segment)
  values
    (p_org, v_cancelled, 'Cancelled by Lead',     1, false, true,  'closed_out'),
    (p_org, v_cancelled, 'Disqualified',          2, false, true,  'closed_out'),
    (p_org, v_cancelled, 'Didn''t Answer',        3, false, false, 'in_play'),
    (p_org, v_cancelled, 'Requested',             4, false, false, 'in_play'),
    (p_org, v_cancelled, 'Follow-Up',             5, false, false, 'in_play'),
    (p_org, v_cancelled, 'Cancelled on Calendly', 6, false, true,  'closed_out')
  on conflict (pipeline_id, name) do nothing;

  insert into public.crm_legacy_stage_mappings
    (org_id, legacy_entity_type, legacy_value, pipeline_id, pipeline_stage_id)
  select p_org, 'lead_status', m.legacy_value, m.pipeline_id, s.id
  from (values
      ('Closed',                  v_sales,     'Closed'),
      ('Deposit',                 v_sales,     'Deposit'),
      ('No Show',                 v_sales,     'No Show'),
      ('Follow Up (short term)',  v_sales,     'Follow Up (short term)'),
      ('Follow Up (long term)',   v_sales,     'Follow Up (long term)'),
      ('No Close',                v_sales,     'No Close'),
      ('Bad Fit',                 v_sales,     'Bad Fit'),
      ('DQ',                      v_sales,     'DQ'),
      ('IGNORE',                  v_sales,     'IGNORE'),
      ('Cancelled',               v_cancelled, 'Cancelled by Lead'),
      ('Rescheduling',            v_cancelled, 'Requested')
    ) as m(legacy_value, pipeline_id, stage_name)
  join public.crm_pipeline_stages s
    on s.pipeline_id = m.pipeline_id and s.name = m.stage_name
  on conflict (org_id, legacy_entity_type, legacy_value) do nothing;
end;
$$;

-- 2. New leads are placed as they're inserted --------------------------------

create or replace function public.tg_place_new_lead_on_board()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.crm_stage_id is not null then
    return new;
  end if;
  select s.id into new.crm_stage_id
    from public.crm_pipeline_stages s
    join public.crm_pipelines p on p.id = s.pipeline_id
   where p.org_id = new.org_id
     and p.system_key = 'applications'
     and not p.is_archived
     and not s.is_archived
     and s.system_key = case when coalesce(new.application_partial, false)
                             then 'partial_submit' else 'new_lead' end
   limit 1;
  return new;
end $$;

drop trigger if exists leads_place_on_board on public.leads;
create trigger leads_place_on_board
  before insert on public.leads
  for each row execute function public.tg_place_new_lead_on_board();

-- 3. The leads that are off the board today ---------------------------------

with target as (
  select l.id as lead_id, s.id as stage_id
    from public.leads l
    join public.crm_pipelines p
      on p.org_id = l.org_id
     and not p.is_archived
     and p.system_key = case
           when l.status::text in ('call_booked', 'showed', 'no_show', 'closed') then 'sales'
           else 'applications'
         end
    join public.crm_pipeline_stages s
      on s.pipeline_id = p.id
     and not s.is_archived
     and (
       (s.system_key is not null and s.system_key = case
          when l.status::text = 'call_booked' then 'booked'
          when coalesce(l.application_partial, false) then 'partial_submit'
          when l.status::text in ('dm_received', 'qualified', 'pre_call_assets_sent',
                                  'follow_up', 'disqualified', 'ghosted', 'showed',
                                  'no_show', 'closed') then null
          else 'new_lead'
        end)
       or (s.system_key is null and s.name = case l.status::text
          when 'qualified'            then 'Qualified Application'
          when 'pre_call_assets_sent' then 'Qualified Application'
          when 'follow_up'            then 'Follow-Up'
          when 'disqualified'         then 'DQ'
          when 'ghosted'              then 'Ghosted'
          when 'showed'               then 'Confirmed'
          when 'no_show'              then 'No Show'
          when 'closed'               then 'Closed'
        end)
     )
   where l.crm_stage_id is null
)
update public.leads l
   set crm_stage_id = t.stage_id,
       updated_at = now()
  from target t
 where l.id = t.lead_id
   and l.crm_stage_id is null;

-- Whatever is still unplaced (a dm_received lead — every completed Typeform
-- application so far, since the "opt_in" status write never took — or any
-- other status with no stage of its own) goes to New Lead, or Partial Submit
-- if the application isn't finished.
update public.leads l
   set crm_stage_id = s.id,
       updated_at = now()
  from public.crm_pipelines p
  join public.crm_pipeline_stages s on s.pipeline_id = p.id
 where p.org_id = l.org_id
   and p.system_key = 'applications'
   and not p.is_archived
   and not s.is_archived
   and s.system_key = case when coalesce(l.application_partial, false)
                           then 'partial_submit' else 'new_lead' end
   and l.crm_stage_id is null;

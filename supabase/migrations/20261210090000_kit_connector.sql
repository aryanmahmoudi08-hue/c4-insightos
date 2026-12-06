-- Kit (formerly ConvertKit): marketing email stays in Kit, and what a lead
-- does there (joins a form, starts or finishes a sequence, gets a tag,
-- unsubscribes, bounces, reports spam) shows up in their Ascend OS thread.
--
-- A workspace connects with its Kit v4 API key. Ascend OS registers a signed
-- webhook endpoint in Kit with that key and keeps both the key and the
-- endpoint's signing secret in connector_oauth_tokens, which is service-role
-- only. Neither goes in connector_connections.config: members can read that.

insert into public.connector_registry (id, name, category, auth_method, description, icon, is_available)
values
  ('kit', 'Kit', 'email_marketing', 'api_key',
   'Subscriber activity from Kit (forms, sequences, tags, unsubscribes) via signed webhooks', 'mail', true)
on conflict (id) do nothing;

-- The signing secret of the webhook endpoint a provider gave us when we
-- registered it. Kit returns it once, at creation.
alter table public.connector_oauth_tokens add column if not exists webhook_secret text;

-- The provider's id for an event, so a webhook delivered twice lands once.
-- Nulls are distinct, so every existing row is unaffected.
alter table public.lead_events add column if not exists external_id text;
create unique index if not exists lead_events_org_external_uidx
  on public.lead_events (org_id, external_id);

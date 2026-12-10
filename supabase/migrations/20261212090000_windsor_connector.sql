-- Content Command Center: social and ad numbers through Windsor.ai.
--
-- One Windsor.ai API key per workspace covers every channel that workspace
-- connected in Windsor (Instagram, TikTok, YouTube, LinkedIn, Meta Ads).
-- The key lives in connector_oauth_tokens (service-role only, RLS on with no
-- client policies); connector_connections only says whether it's connected.
--
-- Which channels a workspace shows is organizations.settings.content_channels
-- ({"enabled": [...]}); no schema change is needed for that.
insert into public.connector_registry (id, name, category, auth_method, description, icon, is_available)
values
  ('windsor', 'Windsor.ai', 'advertising', 'api_key',
   'Instagram, TikTok, YouTube, LinkedIn and Meta Ads numbers for the Content Command Center', 'bar-chart', true)
on conflict (id) do nothing;

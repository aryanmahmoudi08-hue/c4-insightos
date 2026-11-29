-- Twilio dialer (calls from the browser) and Sendblue texting (replies and
-- blasts).
--
-- Both ride on the provider-neutral CRM communication tables from
-- 20260822140000_crm_communications_foundation.sql:
--   - a phone line is a crm_communication_accounts row (provider twilio or
--     sendblue, address_value = the number). Inbound webhooks find the
--     workspace through it; the dialer's caller ID is the workspace's default
--     Twilio voice line.
--   - a dialer call is a crm_call_sessions row, its recording a
--     crm_call_recordings row.
--   - a text in or out is a crm_communication_messages row on the lead's
--     thread.
-- Provider credentials never touch the database: they are server
-- environment variables (see docs/twilio-sendblue-setup.md).

/* Sendblue joins the provider lists ---------------------------------- */

ALTER TABLE public.crm_communication_accounts
  DROP CONSTRAINT IF EXISTS crm_communication_accounts_provider_check;
ALTER TABLE public.crm_communication_accounts
  ADD CONSTRAINT crm_communication_accounts_provider_check
  CHECK (provider IN ('gmail', 'twilio', 'outlook', 'sendblue', 'other'));

ALTER TABLE public.crm_communication_messages
  DROP CONSTRAINT IF EXISTS crm_communication_messages_provider_check;
ALTER TABLE public.crm_communication_messages
  ADD CONSTRAINT crm_communication_messages_provider_check
  CHECK (provider IN ('gmail', 'twilio', 'outlook', 'sendblue', 'legacy', 'other'));

-- A Sendblue line sends both SMS and iMessage; it is stored as channel 'sms'.

CREATE INDEX IF NOT EXISTS crm_call_sessions_org_lead_idx
  ON public.crm_call_sessions (org_id, legacy_lead_id, created_at DESC);

/* Opt-outs ------------------------------------------------------------ */

-- Numbers that replied STOP (or were opted out by hand). Checked before
-- every text; a START reply removes the row.
CREATE TABLE IF NOT EXISTS public.sms_opt_outs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  phone text NOT NULL,
  source text NOT NULL DEFAULT 'reply' CHECK (source IN ('reply', 'provider', 'manual')),
  note text,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, phone)
);
ALTER TABLE public.sms_opt_outs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read sms opt-outs" ON public.sms_opt_outs
  FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), org_id));
CREATE POLICY "managers write sms opt-outs" ON public.sms_opt_outs
  FOR ALL TO authenticated
  USING (public.has_org_role(auth.uid(), org_id, ARRAY['owner','admin','sales_manager','growth_ops']::public.app_role[]))
  WITH CHECK (public.has_org_role(auth.uid(), org_id, ARRAY['owner','admin','sales_manager','growth_ops']::public.app_role[]));

/* Blasts -------------------------------------------------------------- */

CREATE TABLE IF NOT EXISTS public.sms_blasts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  body text NOT NULL CHECK (length(btrim(body)) > 0),
  include_opt_out_footer boolean NOT NULL DEFAULT true,
  -- The filters the audience was built from, kept so the list can be explained.
  audience jsonb NOT NULL DEFAULT '{}'::jsonb,
  account_id uuid REFERENCES public.crm_communication_accounts(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'sending', 'paused', 'completed', 'canceled')),
  start_at timestamptz,
  completed_at timestamptz,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sms_blasts_org_idx ON public.sms_blasts (org_id, created_at DESC);
CREATE INDEX IF NOT EXISTS sms_blasts_sending_idx ON public.sms_blasts (status) WHERE status = 'sending';

CREATE TABLE IF NOT EXISTS public.sms_blast_recipients (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  blast_id uuid NOT NULL REFERENCES public.sms_blasts(id) ON DELETE CASCADE,
  lead_id uuid REFERENCES public.leads(id) ON DELETE SET NULL,
  phone text NOT NULL,
  full_name text,
  status text NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'sending', 'sent', 'delivered', 'failed', 'skipped')),
  skip_reason text,
  message_handle text,
  error text,
  sent_at timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (blast_id, phone)
);
CREATE INDEX IF NOT EXISTS sms_blast_recipients_queue_idx
  ON public.sms_blast_recipients (blast_id, status);
CREATE INDEX IF NOT EXISTS sms_blast_recipients_sent_idx
  ON public.sms_blast_recipients (org_id, sent_at) WHERE sent_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS sms_blast_recipients_handle_idx
  ON public.sms_blast_recipients (message_handle) WHERE message_handle IS NOT NULL;

ALTER TABLE public.sms_blasts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sms_blast_recipients ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read sms blasts" ON public.sms_blasts
  FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), org_id));
CREATE POLICY "members read sms blast recipients" ON public.sms_blast_recipients
  FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), org_id));
-- Writes go through server functions (service role), which check the role.

-- Email through Resend: one-to-one email from the Inbox, replies back into
-- the lead's thread, bounces and unsubscribes, and the mentee payment and
-- renewal reminders that until now could only be queued.
--
-- Rides on the provider-neutral communication tables, like the Sendblue line:
--   - a workspace's sending domain is a crm_communication_accounts row
--     (provider resend, channel email, address_value = the From address,
--     external_account_id = Resend's domain id, settings = the domain name,
--     its DNS records and Resend's verification status).
--   - an email in or out is a crm_communication_messages row on the lead's
--     email thread.
-- The Resend API key and webhook secret are server environment variables and
-- never touch the database.

/* Resend joins the provider lists ------------------------------------- */

ALTER TABLE public.crm_communication_accounts
  DROP CONSTRAINT IF EXISTS crm_communication_accounts_provider_check;
ALTER TABLE public.crm_communication_accounts
  ADD CONSTRAINT crm_communication_accounts_provider_check
  CHECK (provider IN ('gmail', 'twilio', 'outlook', 'sendblue', 'resend', 'other'));

ALTER TABLE public.crm_communication_messages
  DROP CONSTRAINT IF EXISTS crm_communication_messages_provider_check;
ALTER TABLE public.crm_communication_messages
  ADD CONSTRAINT crm_communication_messages_provider_check
  CHECK (provider IN ('gmail', 'twilio', 'outlook', 'sendblue', 'resend', 'legacy', 'other'));

/* Addresses that must not be emailed ----------------------------------- */

-- Unsubscribed, hard-bounced, or marked as spam. Checked before every email;
-- a manager can remove a row by hand (say, a typo that was fixed).
CREATE TABLE IF NOT EXISTS public.email_suppressions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  email text NOT NULL CHECK (email = lower(btrim(email)) AND position('@' in email) > 1),
  reason text NOT NULL CHECK (reason IN ('unsubscribe', 'bounce', 'complaint', 'manual')),
  detail text,
  message_id uuid REFERENCES public.crm_communication_messages(id) ON DELETE SET NULL,
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, email)
);
ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read email suppressions" ON public.email_suppressions
  FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), org_id));
CREATE POLICY "managers write email suppressions" ON public.email_suppressions
  FOR ALL TO authenticated
  USING (public.has_org_role(auth.uid(), org_id, ARRAY['owner','admin','sales_manager','growth_ops']::public.app_role[]))
  WITH CHECK (public.has_org_role(auth.uid(), org_id, ARRAY['owner','admin','sales_manager','growth_ops']::public.app_role[]));

/* Finding the lead a reply came from ----------------------------------- */

CREATE INDEX IF NOT EXISTS leads_org_email_lower_idx
  ON public.leads (org_id, lower(email)) WHERE email IS NOT NULL;

/* Mentee reminders can now actually send -------------------------------- */

ALTER TABLE public.scheduled_communications
  ADD COLUMN IF NOT EXISTS error text,
  ADD COLUMN IF NOT EXISTS message_id uuid REFERENCES public.crm_communication_messages(id) ON DELETE SET NULL;

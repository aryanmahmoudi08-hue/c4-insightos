-- Automations: short recipes on events Ascend OS really records, run by the
-- minute scheduler. The first is Call reminders: when a call is booked, email
-- the confirmation, then text before the call; stop if it's cancelled.
--
--   automations            one row per workspace per recipe: on/off (off until
--                          a manager turns it on) and its steps (what to send,
--                          by which channel, when)
--   automation_runs        one per recipe per call (or later, per lead): the
--                          thing being followed, and why it stopped
--   automation_step_sends  one per run per step: sent (with the message),
--                          skipped or failed, and why. The unique key is what
--                          keeps two scheduler ticks from sending a step twice.
--   message_templates      saved texts and emails a rep inserts in the Inbox
--
-- Writes go through server functions only; members can read.

CREATE TABLE IF NOT EXISTS public.automations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  recipe text NOT NULL CHECK (recipe IN ('call_reminders')),
  enabled boolean NOT NULL DEFAULT false,
  steps jsonb NOT NULL DEFAULT '[]'::jsonb,
  enabled_at timestamptz,
  enabled_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  updated_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (org_id, recipe)
);
CREATE INDEX IF NOT EXISTS automations_enabled_idx ON public.automations (recipe) WHERE enabled;
ALTER TABLE public.automations ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read automations" ON public.automations
  FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), org_id));

CREATE TABLE IF NOT EXISTS public.automation_runs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  automation_id uuid NOT NULL REFERENCES public.automations(id) ON DELETE CASCADE,
  lead_id uuid NOT NULL REFERENCES public.leads(id) ON DELETE CASCADE,
  call_id uuid REFERENCES public.calls(id) ON DELETE CASCADE,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'done', 'stopped')),
  stop_reason text,
  started_at timestamptz NOT NULL DEFAULT now(),
  finished_at timestamptz,
  UNIQUE (automation_id, call_id)
);
CREATE INDEX IF NOT EXISTS automation_runs_active_idx
  ON public.automation_runs (automation_id) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS automation_runs_lead_idx ON public.automation_runs (org_id, lead_id);
ALTER TABLE public.automation_runs ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read automation runs" ON public.automation_runs
  FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), org_id));

CREATE TABLE IF NOT EXISTS public.automation_step_sends (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  run_id uuid NOT NULL REFERENCES public.automation_runs(id) ON DELETE CASCADE,
  step_id text NOT NULL,
  channel text NOT NULL CHECK (channel IN ('sms', 'email')),
  outcome text NOT NULL CHECK (outcome IN ('sending', 'sent', 'skipped', 'failed')),
  reason text,
  message_id uuid REFERENCES public.crm_communication_messages(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (run_id, step_id)
);
CREATE INDEX IF NOT EXISTS automation_step_sends_org_idx
  ON public.automation_step_sends (org_id, created_at DESC);
ALTER TABLE public.automation_step_sends ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read automation sends" ON public.automation_step_sends
  FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), org_id));

CREATE TABLE IF NOT EXISTS public.message_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id uuid NOT NULL REFERENCES public.organizations(id) ON DELETE CASCADE,
  name text NOT NULL CHECK (length(btrim(name)) > 0),
  channel text NOT NULL CHECK (channel IN ('sms', 'email')),
  subject text,
  body text NOT NULL CHECK (length(btrim(body)) > 0),
  created_by uuid REFERENCES auth.users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS message_templates_org_idx ON public.message_templates (org_id, channel, name);
ALTER TABLE public.message_templates ENABLE ROW LEVEL SECURITY;
CREATE POLICY "members read message templates" ON public.message_templates
  FOR SELECT TO authenticated USING (public.is_org_member(auth.uid(), org_id));

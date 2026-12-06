-- Three more automation recipes, and runs that follow more than calls.
--
--   applied_not_booked  a full application with no call booked: nudge to book
--   payment_failed      a failed payment: ask them to fix it, until they pay
--   welcome             a new client's first payment: say hello
--
-- A run now follows one "subject": a call (call reminders), an application
-- (the lead), a failed payment, or a new client. subject_key is unique per
-- automation, so a subject is only ever followed once. trigger_at is when
-- the thing happened, which every step is timed from.

ALTER TABLE public.automations DROP CONSTRAINT IF EXISTS automations_recipe_check;
ALTER TABLE public.automations ADD CONSTRAINT automations_recipe_check
  CHECK (recipe IN ('call_reminders', 'applied_not_booked', 'payment_failed', 'welcome'));

ALTER TABLE public.automation_runs
  ADD COLUMN IF NOT EXISTS subject_key text,
  ADD COLUMN IF NOT EXISTS trigger_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_id uuid REFERENCES public.payments(id) ON DELETE CASCADE,
  ADD COLUMN IF NOT EXISTS client_id uuid REFERENCES public.clients(id) ON DELETE CASCADE;

UPDATE public.automation_runs SET subject_key = 'call:' || call_id::text
  WHERE subject_key IS NULL AND call_id IS NOT NULL;
UPDATE public.automation_runs SET subject_key = 'run:' || id::text WHERE subject_key IS NULL;
ALTER TABLE public.automation_runs ALTER COLUMN subject_key SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS automation_runs_subject_key
  ON public.automation_runs (automation_id, subject_key);
CREATE INDEX IF NOT EXISTS automation_runs_active_lead_idx
  ON public.automation_runs (automation_id, lead_id) WHERE status = 'active';

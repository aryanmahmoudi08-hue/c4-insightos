-- The no-show recipe: a closer marks a call "No Show" (post-call form or
-- "Log a sales call"), and the lead gets a short re-book sequence until they
-- book again or reply. Off until a manager turns it on, like every recipe.
ALTER TABLE public.automations DROP CONSTRAINT IF EXISTS automations_recipe_check;
ALTER TABLE public.automations ADD CONSTRAINT automations_recipe_check
  CHECK (recipe IN ('call_reminders', 'applied_not_booked', 'payment_failed', 'welcome', 'no_show'));

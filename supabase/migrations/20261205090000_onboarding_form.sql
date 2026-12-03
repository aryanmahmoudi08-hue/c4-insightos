-- Each workspace's mentee onboarding questions, and how each is read:
-- red (bottleneck), green (double down) or untagged.
--
-- No row means the workspace uses the built-in intake
-- (src/lib/onboarding-questions.ts). A connected Typeform or Google Form
-- fills `questions` from what it sends; managers re-tag, hide, rename or add
-- questions on the Onboarding page.
--
-- Members read it directly. Every write goes through a server function or
-- the form endpoint (service role), which check the caller's role / the
-- form's private link, so there is no write policy.

create table if not exists public.onboarding_form (
  org_id uuid primary key references public.organizations(id) on delete cascade,
  questions jsonb not null default '[]'::jsonb,
  -- Which kind of form last delivered: 'typeform' or 'google_form'.
  source text check (source in ('typeform', 'google_form')),
  last_received_at timestamptz,
  updated_at timestamptz not null default now(),
  constraint onboarding_form_questions_is_array check (jsonb_typeof(questions) = 'array')
);

alter table public.onboarding_form enable row level security;

drop policy if exists "members read onboarding form" on public.onboarding_form;
create policy "members read onboarding form" on public.onboarding_form
  for select to authenticated
  using (public.is_org_member(auth.uid(), org_id));

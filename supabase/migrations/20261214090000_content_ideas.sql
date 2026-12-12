-- Content ideas on the Content Calendar.
--
-- An idea is a `content_pieces` row in the Draft stage of the content
-- pipeline, so it flows through the same Draft → Posted board and lands on
-- the calendar once it has a date. Two things it needs that the table lacks:
--
--   content_type  what kind of content within its funnel stage
--                 (e.g. TOF "controversial", BOF "objection_handling"); the
--                 list lives in src/lib/content-ideas.ts, so it's text, not
--                 an enum the team would need a migration to extend.
--   script_mode   whether it's written out in full or just a hook + notes.

alter table public.content_pieces
  add column if not exists content_type text,
  add column if not exists script_mode text;

alter table public.content_pieces
  drop constraint if exists content_pieces_script_mode_check;
alter table public.content_pieces
  add constraint content_pieces_script_mode_check
  check (script_mode is null or script_mode in ('hook_notes', 'full_script'));

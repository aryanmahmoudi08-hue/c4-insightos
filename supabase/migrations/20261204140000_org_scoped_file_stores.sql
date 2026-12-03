-- Three file stores the app uploads to never existed in this database:
-- win-proof (the public Daily Win form), applicant-resumes (Hiring) and
-- copy-swipes (CopyOS client photos). Every upload to them failed with
-- "Bucket not found". Their access rules did exist, and were open to every
-- signed-in user in every workspace: read, and (for two of them) delete.
--
-- This creates them as private stores and scopes every rule to the
-- workspace whose id is the file's first folder, which is how all three
-- already name their files (<org_id>/...).

-- The workspace a stored file belongs to: its first folder, when that is a
-- workspace id. Never raises, so one oddly named file can't break a query.
create or replace function public.storage_object_org(_name text)
returns uuid
language plpgsql
immutable
as $$
declare
  head text := split_part(coalesce(_name, ''), '/', 1);
begin
  if head ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return head::uuid;
  end if;
  return null;
end;
$$;

-- For the public Daily Win form: the student has no account, so the most
-- that can be checked is that the workspace is real.
create or replace function public.workspace_exists(_org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _org_id is not null and exists (select 1 from public.organizations where id = _org_id);
$$;

revoke all on function public.workspace_exists(uuid) from public;
grant execute on function public.workspace_exists(uuid) to anon, authenticated, service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values
  ('win-proof', 'win-proof', false, 10485760,
    array['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/heic', 'image/heif']),
  ('applicant-resumes', 'applicant-resumes', false, 10485760,
    array[
      'application/pdf',
      'application/msword',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ]),
  ('copy-swipes', 'copy-swipes', false, 10485760,
    array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do update
  set public = false,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

-- ── win-proof: students upload without an account; the workspace reads ──
drop policy if exists "anon upload win proof" on storage.objects;
create policy "anon upload win proof" on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'win-proof'
    and public.workspace_exists(public.storage_object_org(name))
  );

drop policy if exists "members read win proof" on storage.objects;
create policy "members read win proof" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'win-proof'
    and public.is_org_member(auth.uid(), public.storage_object_org(name))
  );

drop policy if exists "members delete win proof" on storage.objects;
create policy "owners delete win proof" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'win-proof'
    and public.has_org_role(
      auth.uid(), public.storage_object_org(name), array['owner', 'admin']::public.app_role[]
    )
  );

-- ── applicant-resumes: the workspace's own hiring pipeline ──
drop policy if exists "members upload applicant resumes" on storage.objects;
create policy "members upload applicant resumes" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'applicant-resumes'
    and public.is_org_member(auth.uid(), public.storage_object_org(name))
  );

drop policy if exists "members read applicant resumes" on storage.objects;
create policy "members read applicant resumes" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'applicant-resumes'
    and public.is_org_member(auth.uid(), public.storage_object_org(name))
  );

drop policy if exists "members delete applicant resumes" on storage.objects;
create policy "owners delete applicant resumes" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'applicant-resumes'
    and public.has_org_role(
      auth.uid(), public.storage_object_org(name), array['owner', 'admin']::public.app_role[]
    )
  );

-- ── copy-swipes: CopyOS files, worked on by the workspace's members ──
drop policy if exists "auth upload swipe images" on storage.objects;
create policy "members upload swipe images" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'copy-swipes'
    and public.is_org_member(auth.uid(), public.storage_object_org(name))
  );

drop policy if exists "auth read swipe images" on storage.objects;
create policy "members read swipe images" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'copy-swipes'
    and public.is_org_member(auth.uid(), public.storage_object_org(name))
  );

drop policy if exists "auth update swipe images" on storage.objects;
create policy "members update swipe images" on storage.objects
  for update to authenticated
  using (
    bucket_id = 'copy-swipes'
    and public.is_org_member(auth.uid(), public.storage_object_org(name))
  )
  with check (
    bucket_id = 'copy-swipes'
    and public.is_org_member(auth.uid(), public.storage_object_org(name))
  );

drop policy if exists "auth delete swipe images" on storage.objects;
create policy "members delete swipe images" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'copy-swipes'
    and public.is_org_member(auth.uid(), public.storage_object_org(name))
  );

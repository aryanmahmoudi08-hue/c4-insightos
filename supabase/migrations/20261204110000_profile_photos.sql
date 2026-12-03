-- Everyone can upload their own profile picture (Settings → Your profile).
--
-- profiles.avatar_url keeps holding an object path, not a URL. Photos carried
-- over from a request-access application stay in applicant-photos; photos
-- people upload themselves go here, under <user_id>/. Readers pick the
-- bucket from the path's shape (src/lib/profile-photo.ts).

-- True when two people are members of at least one common workspace.
create or replace function public.shares_workspace(_viewer uuid, _person uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select _viewer = _person or exists (
    select 1
    from public.memberships a
    join public.memberships b on b.org_id = a.org_id
    where a.user_id = _viewer and b.user_id = _person
  );
$$;

revoke all on function public.shares_workspace(uuid, uuid) from public, anon;
grant execute on function public.shares_workspace(uuid, uuid) to authenticated, service_role;

-- Private: reads go through short-lived signed URLs. No SVG.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'profile-photos',
  'profile-photos',
  false,
  2097152, -- 2 MB; the browser shrinks photos to 512px before uploading
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types,
      public = excluded.public;

-- Seen by the person and anyone who shares a workspace with them.
drop policy if exists "coworkers read profile photo" on storage.objects;
create policy "coworkers read profile photo" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'profile-photos'
    and public.shares_workspace(auth.uid(), ((storage.foldername(name))[1])::uuid)
  );

-- Changed only by the person themselves.
drop policy if exists "people upload own profile photo" on storage.objects;
create policy "people upload own profile photo" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "people delete own profile photo" on storage.objects;
create policy "people delete own profile photo" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'profile-photos'
    and (storage.foldername(name))[1] = auth.uid()::text
  );

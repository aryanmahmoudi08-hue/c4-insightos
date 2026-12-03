-- Lock down the photos people attach to an access request.
--
-- Until now any signed-in user, in any workspace, could read or delete every
-- object in applicant-photos (20261029130000). Now a photo can be read by:
--   * the owners and admins of the workspace the request went to, and
--   * once approved (approval copies it to profiles.avatar_url), the person
--     and anyone who shares a workspace with them.
-- In both cases the photo must sit in the folder named after the request's
-- own email (what request-access.tsx uploads to), so an applicant can't
-- point their request at someone else's photo. Nobody deletes through the
-- API any more; nothing in the app ever did.
--
-- Uploading stays open to anonymous applicants: they have no account yet.

-- request-access.tsx: email.trim().toLowerCase().replace(/[^a-z0-9]/g, "_")
create or replace function public.applicant_photo_folder(_email text)
returns text
language sql
immutable
as $$
  select regexp_replace(lower(btrim(coalesce(_email, ''))), '[^a-z0-9]', '_', 'g');
$$;

create or replace function public.can_read_applicant_photo(_viewer uuid, _path text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.membership_requests r
    where r.photo_path = _path
      and split_part(_path, '/', 1) = public.applicant_photo_folder(r.email)
      and (
        public.has_org_role(_viewer, r.org_id, array['owner', 'admin']::public.app_role[])
        or exists (
          select 1
          from public.profiles p
          where p.avatar_url = _path
            and public.shares_workspace(_viewer, p.id)
        )
      )
  );
$$;

revoke all on function public.can_read_applicant_photo(uuid, text) from public, anon;
grant execute on function public.can_read_applicant_photo(uuid, text) to authenticated, service_role;

drop policy if exists "members read applicant photo" on storage.objects;
create policy "members read applicant photo" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'applicant-photos'
    and public.can_read_applicant_photo(auth.uid(), name)
  );

drop policy if exists "members delete applicant photo" on storage.objects;

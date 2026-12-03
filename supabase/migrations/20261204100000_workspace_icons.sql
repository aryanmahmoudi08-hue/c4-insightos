-- Each workspace can have its own icon (shown in the sidebar and the
-- workspace switcher). An owner or admin uploads it; every member sees it.

alter table public.organizations add column if not exists icon_path text;

-- Private like the other buckets: reads go through short-lived signed URLs.
-- No SVG: an SVG opened straight from its URL can run script.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'workspace-icons',
  'workspace-icons',
  false,
  2097152, -- 2 MB
  array['image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do update
  set file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types,
      public = excluded.public;

-- Files live under <org_id>/..., so the first path segment scopes access.
drop policy if exists "members read workspace icon" on storage.objects;
create policy "members read workspace icon" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'workspace-icons'
    and public.is_org_member(auth.uid(), ((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "owners upload workspace icon" on storage.objects;
create policy "owners upload workspace icon" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'workspace-icons'
    and public.has_org_role(
      auth.uid(),
      ((storage.foldername(name))[1])::uuid,
      array['owner', 'admin']::public.app_role[]
    )
  );

drop policy if exists "owners delete workspace icon" on storage.objects;
create policy "owners delete workspace icon" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'workspace-icons'
    and public.has_org_role(
      auth.uid(),
      ((storage.foldername(name))[1])::uuid,
      array['owner', 'admin']::public.app_role[]
    )
  );

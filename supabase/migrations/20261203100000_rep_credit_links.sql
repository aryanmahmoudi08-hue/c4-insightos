-- Automatic rep credit: who a call was booked with.
--
-- A Calendly booking names the calendar it was booked on (the host). The
-- host's email and name are stored on the call; they are matched to a closer
-- when credit is worked out (rep-credit.ts), not here, so adding a closer's
-- calendar email later also credits the bookings already on their calendar.
-- A closer's calendar email can differ from their Ascend OS login, so it is
-- its own field on the roster.

alter table public.team_members
  add column if not exists calendar_email text;

alter table public.calls
  add column if not exists host_email text,
  add column if not exists host_name text;

-- Existing Calendly bookings: Calendly's webhook payload carries the
-- scheduled event with its hosts. Where a stored payload has one, copy the
-- first host onto the call. Payloads without it leave the call as is.
update public.calls c
set host_email = lower(h.host_email),
    host_name = h.host_name
from (
  select distinct on (rp.org_id, rp.external_id)
    rp.org_id,
    rp.external_id,
    rp.payload -> 'payload' -> 'scheduled_event' -> 'event_memberships' -> 0 ->> 'user_email'
      as host_email,
    rp.payload -> 'payload' -> 'scheduled_event' -> 'event_memberships' -> 0 ->> 'user_name'
      as host_name
  from public.raw_payloads rp
  where rp.connector_id = 'calendly'
    and rp.external_id is not null
  order by rp.org_id, rp.external_id, rp.received_at desc
) h
where c.source_connector = 'calendly'
  and c.org_id = h.org_id
  and c.external_id = h.external_id
  and h.host_email is not null
  and c.host_email is null;

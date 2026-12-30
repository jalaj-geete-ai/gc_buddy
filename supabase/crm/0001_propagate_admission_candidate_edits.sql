-- NOTE: this migration belongs to the CRM project (lrcimdchhbsgbnvdmpwd), NOT to
-- this portal's project. It is kept here only so the change is versioned with the
-- edge function it drives (supabase/functions/assign-roll-number). It has already
-- been applied to the CRM project; do not run it against the portal database.
--
-- Background: the roll number and the GC Buddy student records were written once,
-- by on_admission_insert, and never again. Editing a candidate's name or phone in
-- the admissions dashboard therefore changed nothing in GC Buddy or the attendance
-- portal -- and when an existing admission record was reused for a different
-- candidate, that candidate silently inherited the previous person's name and
-- phone against their roll number. GCT26563 read "nirdosh" in the CRM and
-- "MAGHENDRA SHARMA" in GC Buddy for exactly this reason.
--
-- Scoped to the two columns GC Buddy copies, with a WHEN guard, so the ordinary
-- stream of stage/payment/document updates does not call out -- and neither does
-- the edge function's own roll_number write-back.
create or replace function public.notify_roll_candidate_change()
returns trigger
language plpgsql
security definer
set search_path = public, net, extensions
as $$
begin
  perform net.http_post(
    url     := 'https://uxdrldreaockdloqvojs.functions.supabase.co/assign-roll-number',
    body    := jsonb_build_object(
      'type',       'UPDATE',
      'table',      'admissions',
      'schema',     'public',
      'record',     row_to_json(new)::jsonb,
      'old_record', row_to_json(old)::jsonb
    ),
    headers := jsonb_build_object('Content-Type', 'application/json'),
    timeout_milliseconds := 5000
  );
  return new;
end;
$$;

drop trigger if exists on_admission_candidate_change on public.admissions;

create trigger on_admission_candidate_change
  after update of candidate_name, candidate_phone on public.admissions
  for each row
  when (old.candidate_name  is distinct from new.candidate_name
     or old.candidate_phone is distinct from new.candidate_phone)
  execute function public.notify_roll_candidate_change();

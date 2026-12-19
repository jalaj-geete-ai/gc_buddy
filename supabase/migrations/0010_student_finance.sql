-- Fee and arrears data, mirrored from the admissions table in the separate
-- GC-videofunnel project (program_fee, collected_amount, full_payment,
-- financing_type) and from the emi_student EMI export (arrears, outstanding,
-- instalment counts).
--
-- SECURITY. Every other table in this project is readable with the anon key,
-- which is fine for attendance but not for fees. This one is not: RLS is on
-- with NO policy at all, and the grants are revoked, so anon and authenticated
-- are refused outright. The only way in is admin_finance(), which demands a
-- session token that admin_login() issues only in exchange for the admin
-- password. Forging is_admin in localStorage therefore reveals the admin TABS
-- but no fee or arrears figure.
--
-- Verified from the browser with the anon key: reading student_finance,
-- admin_session and admin_auth directly are all "permission denied";
-- admin_finance with no token, or a made-up token, raises "not authorised";
-- a wrong password returns null rather than a token.
--
-- STALENESS. arrears_amount/outstanding/next_due/last_paid come from a
-- point-in-time export whose most recent payment is 2026-09-08, so they are
-- recorded with arrears_as_of and the UI labels them with that date. Do not
-- read them as today's position: 180 of the 182 exported rows already have a
-- next_due in the past, which is an artefact of the snapshot's age. The fee
-- and collected columns are current.

create table if not exists public.student_finance (
  roll_number      text primary key,
  program_fee      integer,
  collected_amount integer,
  full_payment     boolean,
  financing_type   text,
  arrears_amount   numeric,
  outstanding      numeric,
  emi_unpaid       integer,
  emi_total        integer,
  next_due         date,
  last_paid        date,
  arrears_as_of    date,
  synced_at        timestamptz default now()
);

alter table public.student_finance enable row level security;
revoke all on table public.student_finance from anon, authenticated;

create table if not exists public.admin_session (
  token      uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '12 hours'
);
alter table public.admin_session enable row level security;
revoke all on table public.admin_session from anon, authenticated;

-- Exchange the admin password for a short-lived token. Returns null on a wrong
-- password, so a caller learns nothing beyond pass/fail.
create or replace function public.admin_login(pw text)
returns uuid
language plpgsql
security definer
set search_path = public, extensions
as $$
declare t uuid;
begin
  if not exists (select 1 from public.admin_auth a
                  where a.id = 1 and a.pw_hash = crypt(pw, a.pw_hash)) then
    return null;
  end if;
  delete from public.admin_session where expires_at < now();
  insert into public.admin_session default values returning token into t;
  return t;
end $$;

create or replace function public.admin_session_valid(tok uuid)
returns boolean
language sql
security definer
set search_path = public
as $$
  select exists (select 1 from public.admin_session
                  where token = tok and expires_at > now());
$$;

-- Attendance joined to money, for the admin dashboard. Refuses without a token.
create or replace function public.admin_finance(tok uuid)
returns table (
  roll_number text, name text, batch_name text,
  present integer, total integer, pct integer, absent_streak integer,
  program_fee integer, collected_amount integer, full_payment boolean,
  financing_type text, arrears_amount numeric, outstanding numeric,
  emi_unpaid integer, emi_total integer, arrears_as_of date
)
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.admin_session_valid(tok) then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  return query
    select v.roll_number, v.name, v.batch_name,
           v.present::integer, v.total::integer, v.pct::integer, v.absent_streak::integer,
           f.program_fee, f.collected_amount, f.full_payment, f.financing_type,
           f.arrears_amount, f.outstanding, f.emi_unpaid, f.emi_total, f.arrears_as_of
    from public.v_student_overview v
    left join public.student_finance f on f.roll_number = v.roll_number
    where v.is_current;
end $$;

revoke all on function public.admin_login(text) from public;
revoke all on function public.admin_finance(uuid) from public;
revoke all on function public.admin_session_valid(uuid) from public;
grant execute on function public.admin_login(text) to anon, authenticated;
grant execute on function public.admin_finance(uuid) to anon, authenticated;

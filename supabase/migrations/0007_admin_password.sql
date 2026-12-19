-- Admin-only password gate.
--
-- The password is verified server-side so it never ships in the JS bundle.
-- admin_auth holds a bcrypt hash; RLS is on with NO policy and the anon/
-- authenticated grants are revoked, so the hash cannot be read with the
-- public key. verify_admin_password() is SECURITY DEFINER and returns only
-- a boolean.
--
-- NOTE: this gate keeps other faculty out of the admin view. It is not a hard
-- security boundary: the site is static, so the session flag lives in
-- localStorage and the anon key still permits attendance reads/writes
-- independently of who is "logged in".
--
-- The password itself is deliberately NOT in this file. Set it with:
--   update public.admin_auth set pw_hash = crypt('<password>', gen_salt('bf', 10)), updated_at = now() where id = 1;

create extension if not exists pgcrypto;

create table if not exists public.admin_auth (
  id          int primary key default 1,
  pw_hash     text not null,
  updated_at  timestamptz not null default now(),
  constraint admin_auth_single_row check (id = 1)
);

alter table public.admin_auth enable row level security;
revoke all on table public.admin_auth from anon, authenticated;

create or replace function public.verify_admin_password(pw text)
returns boolean
language sql
security definer
set search_path = public, extensions
as $$
  select exists (
    select 1 from public.admin_auth
    where id = 1 and pw_hash = crypt(pw, pw_hash)
  );
$$;

revoke all on function public.verify_admin_password(text) from public;
grant execute on function public.verify_admin_password(text) to anon, authenticated;

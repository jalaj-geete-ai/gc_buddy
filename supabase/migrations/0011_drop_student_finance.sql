-- Removes the fee data that backed the "Money at risk" dashboard block, which
-- was taken out of the app in the preceding commit.
--
-- Dropped:
--   student_finance    -- per-student fee totals imported from the EMI export
--   admin_finance(uuid)-- the token-gated reader; the only thing that used it
--
-- Deliberately KEPT:
--   approved_students.phone  -- the Students tab searches on it
--   admin_login / admin_session / admin_session_valid
--       The finance view was not the only reason for the token. It is still the
--       admin session marker: issued by the server for a correct password, so a
--       better one than a self-set flag in localStorage.
--
-- The source of truth for fees is the admissions table in the GC-videofunnel
-- project, not this database. Re-import from there if the figures are wanted
-- again; the schema this dropped is recorded in 0010_student_finance.sql.

drop function if exists public.admin_finance(uuid);
drop table if exists public.student_finance;

-- Two changes behind the Students tab and batch administration.
--
-- 1. approved_students.phone, so a student can be looked up by mobile number.
--    Nothing in THIS project mapped a roll number to a phone. The source is the
--    admissions table in the separate GC-videofunnel project, which backs the
--    admissions dashboard and holds candidate_phone beside roll_number; joining
--    on roll number (not name) matched 363 of 366 enrolled students exactly.
--    Numbers are stored as entered -- a few carry a 91 prefix or spaces -- and
--    the Students tab strips non-digits before matching, so searching the plain
--    ten digits finds them either way.
--
-- 2. v_student_overview now measures attendance against every class the batch
--    held SINCE the student joined, rather than only the classes they have a
--    mark for. A student who stops being marked altogether now counts absent,
--    which is the behaviour the portal wants for spotting disengagement.
--    Sessions still merge into one class-day: attending Morning or Evening
--    counts Present. Inactive enrolments stay in the view (the UI filters them)
--    so a student removed from a batch keeps their history.

alter table public.approved_students add column if not exists phone text;
create index if not exists idx_approved_students_phone on public.approved_students (phone);

drop view if exists public.v_student_overview;

create view public.v_student_overview as
with class_days as (
  select a.batch_name, a.date
  from public.attendance_records a
  group by a.batch_name, a.date
),
marks as (
  select a.batch_name, a.roll_number, a.date,
         bool_or(a.status = 'Present') as present
  from public.attendance_records a
  group by a.batch_name, a.roll_number, a.date
),
joined as (
  -- when start_date is absent, fall back to the student's first marked class
  select e.batch_name, e.roll_number, e.is_active, e.slot, e.start_date,
         coalesce(e.start_date,
                  (select min(m.date) from marks m
                    where m.batch_name = e.batch_name and m.roll_number = e.roll_number)
         ) as eff_start
  from public.batch_enrollments e
),
scoped as (
  select j.batch_name, j.roll_number, c.date, m.present
  from joined j
  join class_days c
    on c.batch_name = j.batch_name
   and (j.eff_start is null or c.date >= j.eff_start)
  left join marks m
    on m.batch_name = j.batch_name and m.roll_number = j.roll_number and m.date = c.date
),
agg as (
  select s.batch_name, s.roll_number,
         count(*) filter (where s.present)         as present,
         count(*)                                  as total,
         count(*) filter (where s.present is null)  as unmarked,
         max(s.date)                               as last_class,
         max(s.date) filter (where s.present)      as last_present
  from scoped s group by s.batch_name, s.roll_number
),
ranked as (
  -- streak mirrors the grid: counted over marked classes only, most recent
  -- first, so trailing unmarked classes are skipped
  select m.batch_name, m.roll_number, m.present,
         row_number() over (partition by m.batch_name, m.roll_number order by m.date desc) as rn
  from marks m
),
streak as (
  select r.batch_name, r.roll_number,
         coalesce(min(r.rn) filter (where r.present) - 1, max(r.rn)) as absent_streak
  from ranked r group by r.batch_name, r.roll_number
),
current_batch as (
  -- students who changed batch are judged on their most recent one
  select e.roll_number as cb_roll, e.batch_name as cb_batch,
         (row_number() over (
           partition by e.roll_number
           order by e.start_date desc nulls last,
                    b.start_year desc, b.start_month desc, b.seq desc
         ) = 1) as cb_is_current
  from public.batch_enrollments e
  join public.batches b on b.batch_name = e.batch_name
  where e.is_active
)
select e.batch_name,
       e.roll_number,
       s.name,
       s.phone,
       e.slot,
       e.start_date,
       e.is_active,
       coalesce(g.present, 0)  as present,
       coalesce(g.total, 0)    as total,
       coalesce(g.unmarked, 0) as unmarked,
       case when coalesce(g.total,0) > 0
            then round(100.0 * g.present / g.total) end as pct,
       coalesce(st.absent_streak, 0) as absent_streak,
       g.last_class,
       g.last_present,
       coalesce(cb.cb_is_current, false) as is_current
from public.batch_enrollments e
join public.approved_students s on s.roll_number = e.roll_number
left join agg    g  on g.batch_name = e.batch_name and g.roll_number = e.roll_number
left join streak st on st.batch_name = e.batch_name and st.roll_number = e.roll_number
left join current_batch cb on cb.cb_batch = e.batch_name and cb.cb_roll = e.roll_number;

grant select on public.v_student_overview to anon, authenticated;

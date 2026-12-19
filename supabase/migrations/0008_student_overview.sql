-- Per-student attendance on the rule the portal actually uses:
-- a student may attend morning OR evening, and attending either counts Present.
--
-- v_batch_attendance counts each SESSION separately, so a student who reliably
-- attends only one session reads ~50%: an evening-only student marked across
-- 96 session-rows scores 48/96, when by the morning-or-evening rule the same
-- attendance is 48/51 = 94%. This view merges sessions into one class-day
-- first, and also exposes the trailing absent-streak the dashboard and the
-- grid highlight use.
drop view if exists public.v_student_overview;

create view public.v_student_overview as
with day as (
  select a.batch_name, a.roll_number, a.date,
         bool_or(a.status = 'Present') as present
  from public.attendance_records a
  group by a.batch_name, a.roll_number, a.date
),
agg as (
  select d.batch_name, d.roll_number,
         count(*) filter (where d.present)     as present,
         count(*)                              as total,
         max(d.date)                           as last_class,
         max(d.date) filter (where d.present)  as last_present
  from day d group by d.batch_name, d.roll_number
),
ranked as (
  -- most recent class-day first; only marked days exist here, so trailing
  -- unmarked classes are skipped exactly as the grid does
  select d.batch_name, d.roll_number, d.present,
         row_number() over (partition by d.batch_name, d.roll_number order by d.date desc) as rn
  from day d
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
       coalesce(g.present, 0) as present,
       coalesce(g.total, 0)   as total,
       case when coalesce(g.total,0) > 0
            then round(100.0 * g.present / g.total) end as pct,
       coalesce(st.absent_streak, 0) as absent_streak,
       g.last_class,
       g.last_present,
       coalesce(cb.cb_is_current, true) as is_current
from public.batch_enrollments e
join public.approved_students s on s.roll_number = e.roll_number
left join agg    g  on g.batch_name = e.batch_name and g.roll_number = e.roll_number
left join streak st on st.batch_name = e.batch_name and st.roll_number = e.roll_number
left join current_batch cb on cb.cb_batch = e.batch_name and cb.cb_roll = e.roll_number
where e.is_active;

grant select on public.v_student_overview to anon, authenticated;

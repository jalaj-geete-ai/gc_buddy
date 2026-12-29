-- Students who are in no batch right now, for the admin's "Unassigned" list.
--
-- Two kinds land here and the admin needs to tell them apart:
--   * never placed       -- approved/admitted but never put in a batch
--   * removed from one   -- taken off a roster, so last_batch names where from
-- Removing a student already just flips batch_enrollments.is_active, so they
-- fall into this view on their own; nothing else had to change to feed it.
--
-- Attendance is reported because a student with marks who is now in no batch is
-- a dropout, while one with none was never started -- a different problem.
--
-- On the day this was added: 116 rows, of which 31 are demo seed accounts and
-- 85 are real students who had been approved but never placed in a batch --
-- invisible on every other screen until now.

create or replace view public.v_unassigned_students as
with last_enr as (
  select distinct on (roll_number)
         roll_number, batch_name, start_date
  from public.batch_enrollments
  order by roll_number, enrolled_at desc nulls last, id desc
),
att as (
  -- one row per class-day, so Morning+Evening is not double counted
  select roll_number,
         count(*) as marks,
         count(*) filter (where present) as present
  from (select roll_number, date, bool_or(status = 'Present') as present
        from public.attendance_records group by roll_number, date) d
  group by roll_number
)
select s.roll_number,
       s.name,
       s.phone,
       coalesce(s.is_demo, false)              as is_demo,
       s.created_at,
       l.batch_name                            as last_batch,
       (l.roll_number is not null)             as was_enrolled,
       coalesce(a.present, 0)                  as present,
       coalesce(a.marks, 0)                    as marks
from public.approved_students s
left join last_enr l on l.roll_number = s.roll_number
left join att      a on a.roll_number = s.roll_number
where not exists (
  select 1 from public.batch_enrollments e
  where e.roll_number = s.roll_number and e.is_active
);

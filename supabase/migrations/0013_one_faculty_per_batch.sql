-- A batch is taught by exactly one faculty member. The table's primary key is
-- (faculty_id, batch_name), which allowed a batch to be listed against several
-- people -- A1_JAN_01 ended up assigned to both OLINA and Umang Sati that way.
-- The batch name alone is now unique, so a second assignment is rejected instead
-- of quietly piling up, and reassigning means removing the old one first.
--
-- Faculty accounts created in the admin portal are never admins; the admin
-- account is the single one holding the shared password.
alter table public.faculty_batches
  add constraint faculty_batches_one_faculty_per_batch unique (batch_name);

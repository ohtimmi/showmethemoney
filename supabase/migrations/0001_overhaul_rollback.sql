-- Restores the original single-table world. Original expense rows and their
-- paid_by TEXT values are never touched. Dropping trip_id removes the FK, so
-- no cascade fires and no expense rows are deleted.
--
-- Caveat: expenses created by the NEW frontend have paid_by = null; after
-- rollback the old UI would render "null paid" for those rows. Legacy rows
-- are perfectly intact.
begin;

alter table public.expenses drop column if exists trip_id;
alter table public.expenses drop column if exists paid_by_id;

drop table if exists public.expense_splits;
drop table if exists public.trip_participants;
drop table if exists public.trips;
drop table if exists public.people;

notify pgrst, 'reload schema';

commit;

-- Trade-in sourcing commission: the month the Director picks on Payroll
-- ("Count in Nov" or "Keep in Dec"). Empty means not chosen yet, and the
-- Car In month is used as before. Once that month's payroll is confirmed,
-- the app refuses to change it.
-- Adds one empty column to cars. No money moves and no books entry is made.
begin;

alter table public.cars add column if not exists source_credited_month text
 check (source_credited_month is null or source_credited_month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$');

commit;

notify pgrst, 'reload schema';

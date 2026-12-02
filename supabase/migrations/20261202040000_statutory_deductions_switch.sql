-- EPF, SOCSO, EIS and PCB: an On/Off switch per person (Team > Pay settings).
-- Empty means the default: salesmen off, everyone else on.
-- Adds one empty column. Nobody's pay changes until the switch is used.
-- Safe to run twice.
alter table public.users add column if not exists statutory_deductions boolean;

notify pgrst, 'reload schema';

-- Read only: check it is there (should show one row).
select column_name, data_type from information_schema.columns
where table_schema='public' and table_name='users' and column_name='statutory_deductions';

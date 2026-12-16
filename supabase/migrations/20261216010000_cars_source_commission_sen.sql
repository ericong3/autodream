-- Spotter commission can have sen (e.g. RM 2,229.95). It was a whole-number column,
-- so saving a car with 2229.95 failed. Changes the column type only; every saved amount stays the same.
begin;
do $$
begin
  if (select data_type from information_schema.columns where table_schema='public' and table_name='cars' and column_name='source_commission') not in ('integer','bigint','smallint','numeric') then
    raise exception 'STOP: cars.source_commission is not what we expected. No changes made.';
  end if;
end $$;
alter table public.cars alter column source_commission type numeric(12,2) using source_commission::numeric(12,2);
notify pgrst, 'reload schema';
commit;

-- Check: should say numeric
select column_name, data_type, numeric_precision, numeric_scale
from information_schema.columns where table_schema='public' and table_name='cars' and column_name='source_commission';

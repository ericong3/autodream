-- Introducer on the deal: who brought the buyer (our salesperson or a registered outside agent).
-- Paid and booked like the spotter. Only adds 4 empty columns to cars; nothing else changes.
alter table public.cars add column if not exists introducer_type text;
alter table public.cars add column if not exists introducer_user_id text;
alter table public.cars add column if not exists introducer_agent_id text;
alter table public.cars add column if not exists introducer_commission numeric(12,2);
do $$ begin
 if not exists(select 1 from pg_constraint where conname='cars_introducer_type_check') then
  alter table public.cars add constraint cars_introducer_type_check check (introducer_type is null or introducer_type in ('internal','external'));
 end if;
 if not exists(select 1 from pg_constraint where conname='cars_introducer_commission_check') then
  alter table public.cars add constraint cars_introducer_commission_check check (introducer_commission is null or introducer_commission >= 0);
 end if;
end $$;
select 'car introducer' as what,
 (select count(*) from information_schema.columns where table_schema='public' and table_name='cars' and column_name like 'introducer_%')=4 as ok;

-- Director pay per month: a used car part and a garage part, typed by the Director.
--  * One row per director per month (id = 'YYYY-MM:<user id>').
--  * The used car part becomes the director's used car pay (Director Fee) at
--    Confirm payroll and goes into the used car books.
--  * The garage part is kept here and shown on the payslip only. It never goes
--    into the used car books (garage books come later).
--  * A month that is confirmed (locked) cannot be changed here.
--  * Private: only the app server (service_role) can reach it.
-- Payslips get a garage director fee line (0 for everyone else).
-- No money moves and no books entry is posted by this script.
begin;

create table if not exists public.director_fees (
 id text primary key,
 month text not null check (month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
 user_id text not null references public.users(id),
 used_car numeric(14,2) not null default 0 check (used_car >= 0),
 garage numeric(14,2) not null default 0 check (garage >= 0),
 updated_by text not null,
 updated_at timestamptz not null default now(),
 check (id = month || ':' || user_id)
);

create or replace function public.director_fee_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare m text := case when tg_op = 'DELETE' then old.month else new.month end;
begin
 if tg_op = 'UPDATE' and (new.month <> old.month or new.user_id <> old.user_id) then raise exception 'DIRECTOR_FEE_LOCKED'; end if;
 if exists(select 1 from payroll_months p where p.month = m) or tg_op = 'UPDATE' and exists(select 1 from payroll_months p where p.month = old.month) then
  raise exception 'DIRECTOR_FEE_LOCKED';
 end if;
 if tg_op = 'DELETE' then return old; end if;
 return new;
end $$;

drop trigger if exists director_fee_guard on public.director_fees;
create trigger director_fee_guard before insert or update or delete on public.director_fees
 for each row execute function public.director_fee_guard();

alter table public.director_fees enable row level security;
revoke all on table public.director_fees from public, anon, authenticated;
grant select, insert, update on table public.director_fees to service_role;
revoke all on function public.director_fee_guard() from public, anon, authenticated;

alter table public.payslips add column if not exists garage_fee numeric(14,2) not null default 0 check (garage_fee >= 0);

commit;

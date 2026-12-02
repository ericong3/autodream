-- Payroll months: Check, Confirm and lock, Pay.
--
-- When the Director presses "Confirm payroll", the month's numbers are saved
-- here (each person, each car, the bill ids) and the month is locked. A locked
-- month always shows these saved numbers and is never worked out again.
--
--   * One row per month. Saving the same month twice is refused.
--   * A saved row is never changed. Unlocking deletes the row.
--   * Unlocking is refused once anyone in that month has been paid.
--   * Private like payslips: only the app server (service_role) can reach it.
--     The server lets only the Director save or unlock, and only the Director
--     and shareholders read it.
-- No money moves and no books entry is posted by this script.
begin;

create table public.payroll_months (
 id text primary key check (id ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
 month text not null unique check (month = id),
 mode text not null check (mode in ('confirmed','as_is')),
 total numeric(14,2) not null check (total >= 0),
 people jsonb not null check (jsonb_typeof(people) = 'array'),
 payment_ids text[] not null default '{}',
 locked_by text not null,
 locked_at timestamptz not null default now()
);

create function public.payroll_month_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare paid boolean := false;
begin
 if tg_op = 'UPDATE' then raise exception 'PAYROLL_SAVED_CANNOT_CHANGE'; end if;
 -- DELETE = unlock: only while nobody in the month is paid.
 if exists(select 1 from payments p where p.id = any(old.payment_ids) and p.status = 'transferred') then paid := true; end if;
 if not paid and to_regclass('public.uc_company_bank_allocations') is not null then
  execute 'select exists(select 1 from uc_company_bank_allocations a where a.payment_id = any($1))' into paid using old.payment_ids;
 end if;
 if paid then raise exception 'PAYROLL_PAID'; end if;
 return old;
end $$;

create trigger payroll_month_guard before update or delete on public.payroll_months
 for each row execute function public.payroll_month_guard();

alter table public.payroll_months enable row level security;
revoke all on table public.payroll_months from public, anon, authenticated;
grant select, insert, delete on table public.payroll_months to service_role;
revoke all on function public.payroll_month_guard() from public, anon, authenticated;

commit;

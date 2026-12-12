-- Director pay: an allowance next to each part.
--  * Used car allowance: its own Allowance pay line in the used car books (paid with the used car part).
--  * Garage allowance: payslip only, like the garage part.
-- Confirm / Undo rules stay the same, now covering the allowance pay line too.
-- No money moves and no books entry is posted by this script.
begin;

alter table public.director_fees add column if not exists used_car_allowance numeric(14,2) not null default 0 check (used_car_allowance >= 0);
alter table public.director_fees add column if not exists garage_allowance numeric(14,2) not null default 0 check (garage_allowance >= 0);
alter table public.director_fees add column if not exists allowance_payment_id text;
alter table public.payslips add column if not exists garage_allowance numeric(14,2) not null default 0;

create or replace function public.director_fee_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if tg_op = 'DELETE' then
  if old.confirmed_at is not null then raise exception 'DIRECTOR_PAY_CONFIRMED'; end if;
  return old;
 end if;
 if tg_op = 'UPDATE' and (new.id <> old.id or new.month <> old.month or new.user_id <> old.user_id) then raise exception 'DIRECTOR_PAY_CONFIRMED'; end if;
 -- A confirmed month only changes by Undo: same amounts, and its pay lines already removed.
 if tg_op = 'UPDATE' and old.confirmed_at is not null then
  if new.confirmed_at is null and new.payment_id is null and new.allowance_payment_id is null
   and new.used_car = old.used_car and new.garage = old.garage
   and new.used_car_allowance = old.used_car_allowance and new.garage_allowance = old.garage_allowance
   and (old.payment_id is null or not exists(select 1 from payments p where p.id = old.payment_id))
   and (old.allowance_payment_id is null or not exists(select 1 from payments p where p.id = old.allowance_payment_id)) then return new; end if;
  raise exception 'DIRECTOR_PAY_CONFIRMED';
 end if;
 -- Confirm: each used car amount must already have its pay line for the same amount.
 if new.confirmed_at is not null then
  if new.used_car > 0 and not exists(select 1 from payments p where p.id = new.payment_id and p.type = 'salary' and p.recipient_id = new.user_id and p.amount = new.used_car) then
   raise exception 'DIRECTOR_PAY_LINE_MISSING';
  end if;
  if new.used_car = 0 and new.payment_id is not null then raise exception 'DIRECTOR_PAY_LINE_MISSING'; end if;
  if new.used_car_allowance > 0 and not exists(select 1 from payments p where p.id = new.allowance_payment_id and p.type = 'allowance' and p.recipient_id = new.user_id and p.amount = new.used_car_allowance) then
   raise exception 'DIRECTOR_PAY_LINE_MISSING';
  end if;
  if new.used_car_allowance = 0 and new.allowance_payment_id is not null then raise exception 'DIRECTOR_PAY_LINE_MISSING'; end if;
 elsif new.payment_id is not null or new.allowance_payment_id is not null then
  raise exception 'DIRECTOR_PAY_LINE_MISSING';
 end if;
 return new;
end $$;

-- A confirmed director pay line (fee or allowance) that is paid can never be removed.
create or replace function public.director_pay_line_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare paid boolean := old.status = 'transferred';
begin
 if not exists(select 1 from director_fees f where (f.payment_id = old.id or f.allowance_payment_id = old.id) and f.confirmed_at is not null) then return old; end if;
 if not paid and to_regclass('public.uc_company_bank_allocations') is not null then
  execute 'select exists(select 1 from uc_company_bank_allocations a where a.payment_id = $1)' into paid using old.id;
 end if;
 if paid then raise exception 'DIRECTOR_PAY_PAID'; end if;
 return old;
end $$;

revoke all on function public.director_fee_guard(), public.director_pay_line_guard() from public, anon, authenticated;

commit;

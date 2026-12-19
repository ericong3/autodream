-- A customer who bought a car (Final deal or delivered) can't be put in the bin.
-- Only stops the move into the bin; customers already there are untouched.
create or replace function customers_buyer_not_in_bin() returns trigger language plpgsql as $$
begin
  if coalesce(new.is_trashed,false) and not coalesce(old.is_trashed,false)
     and (coalesce(new.delivered,false) or new.cash_work_order is not null or new.loan_work_order is not null) then
    raise exception 'BUYER_NOT_IN_BIN';
  end if;
  return new;
end $$;
drop trigger if exists customers_buyer_not_in_bin on customers;
create trigger customers_buyer_not_in_bin before update of is_trashed on customers
  for each row execute function customers_buyer_not_in_bin();
select exists(select 1 from pg_trigger where tgname='customers_buyer_not_in_bin') as ok;

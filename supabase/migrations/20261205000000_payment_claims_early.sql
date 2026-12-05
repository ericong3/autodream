-- Customer money keyed by the salesman as soon as it is received, not only
-- after delivery:
--  * the booking fee, once a customer has booked a car;
--  * the down payment / balance, part by part, once the Final deal is done.
-- Everything still waits for the Director to confirm before it reaches the
-- bank or the books (money received "to match" until the car's deal lines use it).
--
-- customers.booking_fee_claimed: the booking fee was sent to the Director as a
-- payment proof. Only then does its photo stop counting as "Proof uploaded" on
-- the car's Money in; booking fees saved before this stay as they are.
begin;
do $$ begin
 if to_regclass('public.uc_payment_claims') is null or to_regprocedure('public.uc_payment_claim_action(text,text,jsonb)') is null
  or to_regprocedure('public.uc_payment_claim_salesman(text)') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

alter table customers add column if not exists booking_fee_claimed boolean;

-- The car's salesman: the car's own salesperson, else the buyer's (Final deal)
-- salesman, else the salesman of the customer who paid a booking fee on it.
create or replace function public.uc_payment_claim_salesman(p_car text) returns text language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(nullif(c.assigned_salesperson,''),
  (select cu.assigned_sales_id from customers cu where cu.interested_car_id=c.id and (cu.cash_work_order is not null or cu.loan_work_order is not null) order by cu.id limit 1),
  (select cu.assigned_sales_id from customers cu where cu.interested_car_id=c.id and coalesce(cu.booking_fee,0)>0
    and not coalesce(cu.is_dead,false) and not coalesce(cu.is_trashed,false) order by cu.id limit 1))
 from cars c where c.id=p_car $$;

-- Money can be proven once the car is delivered, has a Final deal, or has a booking
-- fee paid. Never on a car sent out to a dealer.
create function public.uc_payment_claim_open(p_car text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from cars c where c.id=p_car
  and (c.outgoing_consignment is null or c.outgoing_consignment='null'::jsonb)
  and (c.status='delivered'
   or exists(select 1 from customers cu where cu.interested_car_id=c.id and (cu.cash_work_order is not null or cu.loan_work_order is not null))
   or exists(select 1 from customers cu where cu.interested_car_id=c.id and coalesce(cu.booking_fee,0)>0 and not coalesce(cu.is_dead,false) and not coalesce(cu.is_trashed,false)))) $$;

do $$ declare src text;patched text;
 old_rule constant text:='if c.status is distinct from ''delivered'' or c.outgoing_consignment is not null and c.outgoing_consignment<>''null''::jsonb then raise exception ''CAR_NOT_DELIVERED'';end if;';
 new_rule constant text:='if not uc_payment_claim_open(c.id) then raise exception ''NO_DEAL_YET'';end if;';
 old_list constant text:='from cars c2 where c2.status=''delivered'' and (c2.outgoing_consignment is null or c2.outgoing_consignment=''null''::jsonb) and uc_payment_claim_salesman(c2.id)=p_actor';
 new_list constant text:='from cars c2 where uc_payment_claim_salesman(c2.id)=p_actor and uc_payment_claim_open(c2.id)';
begin
 src:=pg_get_functiondef('public.uc_payment_claim_action(text,text,jsonb)'::regprocedure);
 if (length(src)-length(replace(src,old_rule,'')))/length(old_rule)<>2 or position(old_list in src)=0 then raise exception 'PATCH_NOT_APPLIED';end if;
 patched:=replace(replace(src,old_rule,new_rule),old_list,new_list);
 execute patched;
end $$;

revoke all on function uc_payment_claim_open(text),uc_payment_claim_salesman(text) from public,anon,authenticated,service_role;
grant execute on function uc_payment_claim_action(text,text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;

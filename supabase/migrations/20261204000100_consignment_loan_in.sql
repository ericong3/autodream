-- Consignment cars with an open dealer deal: once the bank loan money is saved
-- with "Mark received", the car shows Received on the Delivered tab, the same as
-- our own cars. Only the car's loan status (money_received, disbursement_status,
-- disbursement_date) changes. No bank movement, bill or books entry is made here.
--
-- The loan counts as in when the money saved against the loan line (plus what
-- the bank took off) covers what is left on it, or when one money record is
-- exactly what is left on the loan line. The same rule the car page uses.

-- The bank date the loan came in, or null while it has not.
create or replace function public.uc_consignment_loan_in_on(p_car text) returns date
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare loan payments;left_cents bigint;linked bigint;linked_on date;exact_on date;begin
 if not exists(select 1 from uc_consignment_cases where car_id=p_car) then return null;end if;
 select p.* into loan from payments p
  where p.car_id=p_car and p.type='loan_disbursement' and p.status='pending'
   and not coalesce((to_jsonb(p)->>'obligation_replaced')::boolean,false)
  order by p.id=(select loan_payment_id from uc_consignment_cases where car_id=p_car) desc,p.created_at desc limit 1;
 if loan.id is null then return null;end if;
 left_cents:=coalesce(uc_commission_cents(to_jsonb(loan)->'amount'),0)-uc_company_paid_cents(loan.id);
 if left_cents<=0 then return null;end if;
 select coalesce(sum(x.amount_cents+coalesce((select sum(d.amount_cents) from uc_money_deductions d where d.money_id=x.id),0)),0),max(x.received_on)
  into linked,linked_on
  from uc_money_received x join uc_money_deduction_sets s on s.money_id=x.id
  where s.loan_payment_id=loan.id and x.car_id=p_car and x.state='to_match';
 if linked>=left_cents then return linked_on;end if;
 select max(x.received_on) into exact_on from uc_money_received x
  where x.car_id=p_car and x.state='to_match' and x.amount_cents=left_cents
   and not exists(select 1 from uc_money_deduction_sets s where s.money_id=x.id);
 return exact_on;
end $$;

-- Marks the car's loan as received when it is in. Returns true when it changed the car.
create or replace function public.uc_consignment_loan_sync(p_car text) returns boolean
language plpgsql security definer set search_path=public,pg_temp as $$
declare c cars;day date;old_ctx text;begin
 select * into c from cars where id=p_car for update;
 if c.id is null or coalesce(c.money_received,false) and c.disbursement_status='disbursed' then return false;end if;
 day:=uc_consignment_loan_in_on(p_car);
 if day is null then return false;end if;
 old_ctx:=current_setting('autodream.consignment_write',true);
 perform set_config('autodream.consignment_write',txid_current()::text||':'||p_car,true);
 update cars set money_received=true,disbursement_status='disbursed',disbursement_date=coalesce(disbursement_date::text,day::text) where id=p_car;
 perform set_config('autodream.consignment_write',coalesce(old_ctx,''),true);
 return true;
end $$;

-- Every "Mark received" (and every payment the Director confirms) runs the check.
alter function uc_money_received_action(text,text,jsonb) rename to uc_money_received_before_consignment_loan;
create function public.uc_money_received_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare res jsonb;begin
 res:=uc_money_received_before_consignment_loan(p_actor,p_action,p_data);
 -- The status is only a label: if it cannot be set, the money is still saved.
 if p_action='record' and res->'entry'->>'carId' is not null then
  begin perform uc_consignment_loan_sync(res->'entry'->>'carId');exception when others then null;end;
 end if;
 return res;
end $$;

revoke all on function uc_consignment_loan_in_on(text),uc_consignment_loan_sync(text),
 uc_money_received_before_consignment_loan(text,text,jsonb),uc_money_received_action(text,text,jsonb) from public,anon,authenticated;
grant execute on function uc_money_received_action(text,text,jsonb) to service_role;

-- PQQ6616 (Perodua Ativa): AmBank loan money already saved, still says Processing.
select uc_consignment_loan_sync('1789370330501-gfq7se1xc');

-- Every dealer-deal car whose loan money is saved. PQQ6616 should now say disbursed / true.
-- Any other car still saying processing is only shown here, not changed.
select c.car_plate,c.make,c.model,c.disbursement_status,coalesce(c.money_received,false) as money_received,uc_consignment_loan_in_on(c.id) as loan_in_on
from uc_consignment_cases k join cars c on c.id=k.car_id
where uc_consignment_loan_in_on(c.id) is not null
order by c.car_plate;

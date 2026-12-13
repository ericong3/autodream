-- Money in (Director/admin): a car's customer money, the same numbers the salesman's
-- "Prove payments" list uses (money due on the car + money already recorded).
-- Read only: changes no data. Works for every delivered car, investor and consignment cars too.
begin;

alter function uc_payment_claim_action(text,text,jsonb) rename to uc_payment_claim_before_car_money;
create function public.uc_payment_claim_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;cid text;
begin
 if p_action<>'car_money' then return uc_payment_claim_before_car_money(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and actor.role in ('director','admin'),false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) x where x<>'carId') then raise exception 'INVALID';end if;
 cid:=p_data->>'carId';
 if coalesce(cid,'')!~'^[A-Za-z0-9_-]{1,100}$' then raise exception 'INVALID';end if;
 return jsonb_build_object('carId',cid,
  'owed',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'type',p.type,'amountCents',coalesce(uc_commission_cents(to_jsonb(p)->'amount'),0),
    'leftCents',case when p.status='transferred' then 0 else greatest(0,coalesce(uc_commission_cents(to_jsonb(p)->'amount'),0)-uc_company_paid_cents(p.id)) end) order by p.created_at,p.id)
   from payments p where p.car_id=cid and p.type in ('customer_collection','loan_disbursement','consignment_collection','supplier_credit_collection')
    and p.status in ('pending','transferred') and not coalesce((to_jsonb(p)->>'obligation_replaced')::boolean,false)),'[]'::jsonb),
  'money',coalesce((select jsonb_agg(jsonb_build_object('amountCents',m.amount_cents,'deductionsCents',coalesce((select sum(d.amount_cents) from uc_money_deductions d where d.money_id=m.id),0)::bigint,
    'loanPaymentId',(select s.loan_payment_id from uc_money_deduction_sets s where s.money_id=m.id),'state',m.state) order by m.received_on,m.recorded_at)
   from uc_money_received m where m.car_id=cid),'[]'::jsonb));
end $$;

revoke all on function uc_payment_claim_before_car_money(text,text,jsonb),uc_payment_claim_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_payment_claim_action(text,text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;

-- Save deal also sets the purchase price used by the deal (before approval).
--  * Take back: the take back amount is the purchase price.
--  * Profit sharing: the purchase price typed on the step (capitalCents).
-- The deal's saved purchase price (capital_cents) and the car's "Bought for"
-- always move together. No reason, no history.
begin;
do $$ begin
 if to_regprocedure('public.uc_consignment_finance_before_price(text,text,jsonb)') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

create or replace function uc_consignment_case_fixed() returns trigger language plpgsql set search_path=public,pg_temp as $$ begin
 if tg_op='UPDATE' and old.approved_at is null and new.approved_at is null and old.customer_payment_id is null and old.loan_payment_id is null and old.lender_payment_id is null
  and current_setting('autodream.consignment_write',true)=txid_current()::text||':'||old.car_id and to_jsonb(old)-array['customer_payment_id','loan_payment_id','lender_payment_id']=to_jsonb(new)-array['customer_payment_id','loan_payment_id','lender_payment_id'] then return new;end if;
 if tg_op='UPDATE' and old.approved_at is null and new.approved_at is not null and new.approved_by is not null and current_setting('autodream.consignment_write',true)=txid_current()::text||':'||old.car_id and to_jsonb(old)-array['approved_at','approved_by','settlement','dealer_payment_id','recovery_payment_id']=to_jsonb(new)-array['approved_at','approved_by','settlement','dealer_payment_id','recovery_payment_id'] then return new;end if;
 if tg_op='UPDATE' and old.approved_at is null and new.approved_at is null and current_setting('autodream.consignment_write',true)=txid_current()::text||':'||old.car_id and to_jsonb(old)-array['dealer_basis_points','fixed_cents']=to_jsonb(new)-array['dealer_basis_points','fixed_cents'] and (old.terms='profit_split' and new.fixed_cents=old.fixed_cents or old.terms='fixed_amount' and new.dealer_basis_points is not distinct from old.dealer_basis_points) and exists(select 1 from uc_consignment_corrections x where x.car_id=old.car_id and x.transaction_id=txid_current() and x.before_terms=jsonb_build_object('dealerBasisPoints',old.dealer_basis_points,'fixedAmountCents',old.fixed_cents) and x.after_terms=jsonb_build_object('dealerBasisPoints',new.dealer_basis_points,'fixedAmountCents',new.fixed_cents)) then return new;end if;
 if tg_op='UPDATE' and old.approved_at is null and new.approved_at is null and new.terms<>old.terms and current_setting('autodream.consignment_write',true)=txid_current()::text||':'||old.car_id
  and to_jsonb(old)-array['terms','dealer_basis_points','fixed_cents']=to_jsonb(new)-array['terms','dealer_basis_points','fixed_cents']
  and exists(select 1 from uc_consignment_corrections x where x.car_id=old.car_id and x.transaction_id=txid_current()
   and x.before_terms=jsonb_build_object('terms',old.terms,'dealerBasisPoints',old.dealer_basis_points,'fixedAmountCents',old.fixed_cents)
   and x.after_terms=jsonb_build_object('terms',new.terms,'dealerBasisPoints',new.dealer_basis_points,'fixedAmountCents',new.fixed_cents)) then return new;end if;
 -- Save deal (before approval, no reason): type, share, take back and purchase price.
 if tg_op='UPDATE' and old.approved_at is null and new.approved_at is null and current_setting('autodream.deal_edit',true)=txid_current()::text||':'||old.car_id
  and to_jsonb(old)-array['terms','dealer_basis_points','fixed_cents','capital_cents']=to_jsonb(new)-array['terms','dealer_basis_points','fixed_cents','capital_cents'] then return new;end if;
 -- Undo deal (approved, dealer not paid).
 if tg_op='UPDATE' and old.approved_at is not null and new.approved_at is null and new.approved_by is null and new.settlement is null and new.dealer_payment_id is null and new.recovery_payment_id is null
  and current_setting('autodream.deal_undo',true)=txid_current()::text||':'||old.car_id
  and to_jsonb(old)-array['approved_at','approved_by','settlement','dealer_payment_id','recovery_payment_id']=to_jsonb(new)-array['approved_at','approved_by','settlement','dealer_payment_id','recovery_payment_id'] then return new;end if;
 raise exception 'IMMUTABLE_HISTORY';end $$;

alter function uc_consignment_finance(text,text,jsonb) rename to uc_consignment_finance_before_capital;
create function public.uc_consignment_finance(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;k uc_consignment_cases;cmd uc_consignment_commands;cid text;req text;new_terms text;bp integer;fixed bigint;capital bigint;old_ctx text;
begin
 if p_action<>'set_terms' then return uc_consignment_finance_before_capital(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor for share;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and actor.role='director',false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) x where x not in ('carId','expectedRevision','terms','dealerBasisPoints','fixedAmountCents','capitalCents','requestId')) then raise exception 'INVALID';end if;
 cid:=p_data->>'carId';if coalesce(cid,'')!~'^[A-Za-z0-9_-]{1,100}$' then raise exception 'INVALID';end if;
 req:=p_data->>'requestId';if coalesce(req,'')!~'^[A-Za-z0-9_-]{16,80}$' then raise exception 'INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('company-trade-in-funding',0));perform pg_advisory_xact_lock(hashtextextended('consignment:'||p_actor||':'||req,0));
 select * into cmd from uc_consignment_commands where actor_id=p_actor and request_id=req;
 if found then if cmd.payload is distinct from jsonb_build_object('action',p_action,'data',p_data) then raise exception 'REQUEST_CHANGED';end if;return uc_consignment_view(cmd.car_id)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cmd.car_id),'journals','[]'::jsonb);end if;
 perform 1 from cars where id=cid for update;perform 1 from payments where car_id=cid order by id for update;
 select * into k from uc_consignment_cases where car_id=cid for update;
 if k.car_id is null then raise exception 'CONSIGNMENT_CASE_REQUIRED';end if;
 if k.approved_at is not null then raise exception 'CONSIGNMENT_ALREADY_APPROVED';end if;
 if (uc_consignment_view(cid)->>'termsRevision') is distinct from p_data->>'expectedRevision' then raise exception 'SOURCE_CHANGED';end if;
 new_terms:=p_data->>'terms';
 if jsonb_typeof(p_data->'terms') is distinct from 'string' or new_terms not in ('fixed_amount','profit_split') then raise exception 'INVALID';end if;
 if new_terms='profit_split' then
  if p_data?'fixedAmountCents' or jsonb_typeof(p_data->'dealerBasisPoints') is distinct from 'number' or coalesce(p_data->>'dealerBasisPoints','')!~'^\d{1,5}$' or (p_data->>'dealerBasisPoints')::integer>10000 then raise exception 'CONSIGNMENT_PERCENT_REQUIRED';end if;
  bp:=(p_data->>'dealerBasisPoints')::integer;fixed:=k.fixed_cents;capital:=k.capital_cents;
  if p_data?'capitalCents' then
   if jsonb_typeof(p_data->'capitalCents') is distinct from 'number' or coalesce(p_data->>'capitalCents','')!~'^[1-9][0-9]{0,11}$' then raise exception 'INVALID';end if;
   capital:=(p_data->>'capitalCents')::bigint;
  end if;
 else
  if p_data?'dealerBasisPoints' or p_data?'capitalCents' or jsonb_typeof(p_data->'fixedAmountCents') is distinct from 'number' or coalesce(p_data->>'fixedAmountCents','')!~'^[1-9][0-9]{0,11}$' then raise exception 'INVALID';end if;
  bp:=null;fixed:=(p_data->>'fixedAmountCents')::bigint;capital:=fixed;
 end if;
 if new_terms=k.terms and bp is not distinct from k.dealer_basis_points and fixed=k.fixed_cents and capital=k.capital_cents then raise exception 'NO_CORRECTION_CHANGE';end if;
 old_ctx:=current_setting('autodream.consignment_write',true);perform set_config('autodream.consignment_write',txid_current()::text||':'||cid,true);
 perform set_config('autodream.deal_edit',txid_current()::text||':'||cid,true);
 update uc_consignment_cases set terms=new_terms,dealer_basis_points=bp,fixed_cents=fixed,capital_cents=capital where car_id=cid;
 perform set_config('autodream.deal_edit','',true);
 update cars set purchase_price=capital::numeric/100,
  consignment=coalesce(consignment,'{}'::jsonb)||jsonb_build_object('terms',new_terms)||case when new_terms='profit_split' then jsonb_build_object('splitPercent',bp::numeric/100) else jsonb_build_object('fixedAmount',fixed::numeric/100) end where id=cid;
 insert into uc_consignment_commands(actor_id,request_id,payload,car_id) values(p_actor,req,jsonb_build_object('action',p_action,'data',p_data),cid);
 perform set_config('autodream.consignment_write',coalesce(old_ctx,''),true);
 return uc_consignment_view(cid)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cid),'journals','[]'::jsonb);
end $$;
revoke all on function uc_consignment_finance_before_capital(text,text,jsonb),uc_consignment_finance(text,text,jsonb),uc_consignment_case_fixed() from public,anon,authenticated,service_role;
grant execute on function uc_consignment_finance(text,text,jsonb) to service_role;

-- QAA3611R: the take back RM 21,000 already saved is also its purchase price.
do $$ declare k uc_consignment_cases;begin
 select * into k from uc_consignment_cases where car_id='1785125634276-pdfy8xhxh';
 if k.car_id is not null and k.approved_at is null and k.terms='fixed_amount' and k.capital_cents<>k.fixed_cents then
  perform set_config('autodream.deal_edit',txid_current()::text||':'||k.car_id,true);
  update uc_consignment_cases set capital_cents=k.fixed_cents where car_id=k.car_id;
  perform set_config('autodream.deal_edit','',true);
 end if;
end $$;
commit;

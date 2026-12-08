-- Dealer deal: switch between Take back and Profit sharing before approval.
-- Until the Director approves the dealer amount, "Correct terms" may now also
-- change the deal type: { terms:'fixed_amount', fixedAmountCents } or
-- { terms:'profit_split', dealerBasisPoints }. Same rules as any correction:
-- Director only, a reason, the current terms revision, recorded in
-- uc_consignment_corrections (before/after now carry the type). No bank money
-- moves and no books entry is made; the agreement for the old terms is marked old.
begin;
do $$ begin
 if to_regprocedure('public.uc_consignment_finance(text,text,jsonb)') is null or to_regclass('public.uc_consignment_corrections') is null
  or to_regprocedure('public.uc_consignment_view(text)') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

-- The case row: the existing three changes, plus a type switch backed by its correction.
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
 raise exception 'IMMUTABLE_HISTORY';end $$;

alter function uc_consignment_finance(text,text,jsonb) rename to uc_consignment_finance_before_switch;
create function public.uc_consignment_finance(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;k uc_consignment_cases;cmd uc_consignment_commands;cid text;req text;new_terms text;bp integer;fixed bigint;old_ctx text;
begin
 if p_action<>'correct_terms' or jsonb_typeof(p_data) is distinct from 'object' or not(p_data?'terms') then return uc_consignment_finance_before_switch(p_actor,p_action,p_data);end if;
 new_terms:=p_data->>'terms';
 if jsonb_typeof(p_data->'terms') is distinct from 'string' or new_terms not in ('fixed_amount','profit_split') then raise exception 'INVALID';end if;
 cid:=p_data->>'carId';if coalesce(cid,'')!~'^[A-Za-z0-9_-]{1,100}$' then raise exception 'INVALID';end if;
 req:=p_data->>'requestId';if coalesce(req,'')!~'^[A-Za-z0-9_-]{16,80}$' then raise exception 'INVALID';end if;
 -- A repeat of a switch already done gives the same answer.
 select * into cmd from uc_consignment_commands where actor_id=p_actor and request_id=req and payload=jsonb_build_object('action',p_action,'data',p_data);
 if found then return uc_consignment_view(cmd.car_id)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cmd.car_id),'journals','[]'::jsonb);end if;
 select * into k from uc_consignment_cases where car_id=cid;
 -- Same type: the ordinary correction.
 if k.car_id is null or k.terms=new_terms then return uc_consignment_finance_before_switch(p_actor,p_action,p_data-'terms');end if;

 select * into actor from garage_building_staff where id=p_actor for share;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and actor.role='director',false) then raise exception 'NOT_ALLOWED';end if;
 if exists(select 1 from jsonb_object_keys(p_data) x where x not in ('carId','expectedRevision','dealerBasisPoints','fixedAmountCents','reason','requestId','terms')) then raise exception 'INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('company-trade-in-funding',0));perform pg_advisory_xact_lock(hashtextextended('consignment:'||p_actor||':'||req,0));
 select * into cmd from uc_consignment_commands where actor_id=p_actor and request_id=req;
 if found then if cmd.payload is distinct from jsonb_build_object('action',p_action,'data',p_data) then raise exception 'REQUEST_CHANGED';end if;return uc_consignment_view(cmd.car_id)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cmd.car_id),'journals','[]'::jsonb);end if;
 perform 1 from cars where id=cid for update;perform 1 from payments where car_id=cid order by id for update;
 select * into k from uc_consignment_cases where car_id=cid for update;
 if k.approved_at is not null then raise exception 'CONSIGNMENT_APPROVED_CORRECTION_REQUIRED';end if;
 if (uc_consignment_view(cid)->>'termsRevision') is distinct from p_data->>'expectedRevision' then raise exception 'SOURCE_CHANGED';end if;
 if jsonb_typeof(p_data->'reason') is distinct from 'string' or length(trim(coalesce(p_data->>'reason',''))) not between 5 and 1000 then raise exception 'CORRECTION_REASON_REQUIRED';end if;
 if new_terms='profit_split' then
  if p_data?'fixedAmountCents' or jsonb_typeof(p_data->'dealerBasisPoints') is distinct from 'number' or coalesce(p_data->>'dealerBasisPoints','')!~'^\d{1,5}$' or (p_data->>'dealerBasisPoints')::integer>10000 then raise exception 'CONSIGNMENT_PERCENT_REQUIRED';end if;
  bp:=(p_data->>'dealerBasisPoints')::integer;fixed:=k.fixed_cents;
 else
  if p_data?'dealerBasisPoints' or jsonb_typeof(p_data->'fixedAmountCents') is distinct from 'number' or coalesce(p_data->>'fixedAmountCents','')!~'^[1-9][0-9]{0,11}$' then raise exception 'INVALID';end if;
  bp:=null;fixed:=(p_data->>'fixedAmountCents')::bigint;
 end if;

 old_ctx:=current_setting('autodream.consignment_write',true);perform set_config('autodream.consignment_write',txid_current()::text||':'||cid,true);
 insert into uc_consignment_corrections(car_id,actor_id,request_id,expected_revision,reason,before_terms,after_terms) values(cid,p_actor,req,p_data->>'expectedRevision',trim(p_data->>'reason'),
  jsonb_build_object('terms',k.terms,'dealerBasisPoints',k.dealer_basis_points,'fixedAmountCents',k.fixed_cents),
  jsonb_build_object('terms',new_terms,'dealerBasisPoints',bp,'fixedAmountCents',fixed));
 update uc_consignment_cases set terms=new_terms,dealer_basis_points=bp,fixed_cents=fixed where car_id=cid;
 update cars set consignment=coalesce(consignment,'{}'::jsonb)||jsonb_build_object('terms',new_terms)||case when new_terms='profit_split' then jsonb_build_object('splitPercent',bp::numeric/100) else jsonb_build_object('fixedAmount',fixed::numeric/100) end where id=cid;
 insert into uc_consignment_commands(actor_id,request_id,payload,car_id) values(p_actor,req,jsonb_build_object('action',p_action,'data',p_data),cid);
 perform set_config('autodream.consignment_write',coalesce(old_ctx,''),true);
 return uc_consignment_view(cid)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cid),'journals','[]'::jsonb);
end $$;
revoke all on function uc_consignment_finance_before_switch(text,text,jsonb),uc_consignment_finance(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_consignment_finance(text,text,jsonb) to service_role;
commit;

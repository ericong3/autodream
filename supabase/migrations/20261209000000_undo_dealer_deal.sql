-- Dealer deal: Undo deal and Save deal (Director only, no reason, no history).
--  * undo_approve: takes an approved deal back to "not approved" while the dealer
--    has not been paid. Removes what Approve made: the books entry
--    (uc:consign-close:<car>), the unpaid dealer payout / dealer-owes bill, their
--    bill links and the "agreement comes later" mark. Money already received,
--    the car's bills and the agreement stay as they are.
--  * set_terms: before approval, set Profit sharing % or Take back RM directly.
--    No reason is asked and no correction row is kept.
-- Refused when: the dealer payout or dealer-owes bill has money on it, a bill
-- was paid after Approve, or an approved amount was adjusted after Approve.
begin;
do $$ begin
 if to_regprocedure('public.uc_consignment_finance(text,text,jsonb)') is null or to_regclass('public.uc_consignment_documents_to_follow') is null
  or to_regclass('public.uc_consignment_settlement_adjustments') is null
  or to_regprocedure('public.uc_consignment_finance_before_switch(text,text,jsonb)') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

-- The case row: earlier changes, plus Undo deal and Save deal.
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
 -- Save deal (before approval, no reason).
 if tg_op='UPDATE' and old.approved_at is null and new.approved_at is null and current_setting('autodream.deal_edit',true)=txid_current()::text||':'||old.car_id
  and to_jsonb(old)-array['terms','dealer_basis_points','fixed_cents']=to_jsonb(new)-array['terms','dealer_basis_points','fixed_cents'] then return new;end if;
 -- Undo deal (approved, dealer not paid).
 if tg_op='UPDATE' and old.approved_at is not null and new.approved_at is null and new.approved_by is null and new.settlement is null and new.dealer_payment_id is null and new.recovery_payment_id is null
  and current_setting('autodream.deal_undo',true)=txid_current()::text||':'||old.car_id
  and to_jsonb(old)-array['approved_at','approved_by','settlement','dealer_payment_id','recovery_payment_id']=to_jsonb(new)-array['approved_at','approved_by','settlement','dealer_payment_id','recovery_payment_id'] then return new;end if;
 raise exception 'IMMUTABLE_HISTORY';end $$;

-- Bill links: only Undo deal may remove the links Approve made.
create function public.uc_consignment_bill_source_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$ begin
 if tg_op='DELETE' and current_setting('autodream.deal_undo',true)=txid_current()::text||':'||old.car_id and old.source_journal_id='uc:consign-close:'||old.car_id then return old;end if;
 raise exception 'INVESTOR_JOURNAL_IMMUTABLE';end $$;
drop trigger uc_consignment_sources_fixed on uc_consignment_bill_sources;
create trigger uc_consignment_sources_fixed before update or delete on uc_consignment_bill_sources for each row execute function uc_consignment_bill_source_guard();

-- "Agreement comes later" mark: removed with Undo deal.
create function public.uc_consignment_to_follow_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$ begin
 if tg_op='DELETE' and current_setting('autodream.deal_undo',true)=txid_current()::text||':'||old.car_id then return old;end if;
 raise exception 'IMMUTABLE_HISTORY';end $$;
drop trigger uc_consignment_to_follow_fixed on uc_consignment_documents_to_follow;
create trigger uc_consignment_to_follow_fixed before update or delete on uc_consignment_documents_to_follow for each row execute function uc_consignment_to_follow_guard();

-- Books: also lets Undo deal remove the Approve entry.
create or replace function public.uc_protect_financial_posting() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 -- Nested IFs: payments rows have no source_type, and plpgsql does not short-circuit.
 if TG_TABLE_NAME='journal_entries' and TG_OP='UPDATE' then
  if old.source_type='investor_finance' and old.source_id like 'money-received:%' then
   if current_setting('autodream.money_undo',true)=txid_current()::text||':'||substr(old.source_id,16)
    and new.voided and not coalesce(old.voided,false)
    and (to_jsonb(new)-array['voided','voided_by','voided_at','void_reason'])=(to_jsonb(old)-array['voided','voided_by','voided_at','void_reason']) then return new;end if;
  end if;
 end if;
 if TG_TABLE_NAME='journal_entries' and TG_OP='DELETE' then
  if old.source_type='investor_finance' and old.id='uc:consign-close:'||coalesce(old.car_id,'') then
   if current_setting('autodream.deal_undo',true)=txid_current()::text||':'||old.car_id then return old;end if;
  end if;
 end if;
 if TG_TABLE_NAME='journal_entries' then
  if TG_OP<>'INSERT' then
   if old.source_type='investor_finance' then raise exception 'INVESTOR_JOURNAL_IMMUTABLE';end if;
  end if;
 end if;
 if TG_OP='DELETE' then return old;end if;
 if TG_TABLE_NAME='journal_entries' then
  if new.source_type='investor_finance' then
   if current_setting('autodream.uc_posting',true) is distinct from 'on' then raise exception 'INVESTOR_POSTING_PRIVATE';end if;
   return new;
  end if;
  if exists(select 1 from jsonb_array_elements(new.lines) l where l->>'accountId' in ('acct-investor-payable','acct-inv-investor','acct-rev-investor-share','acct-uc-sale-clearing')) then raise exception 'USE_INVESTOR_POSTING';end if;
 end if;
 if new.car_id is not null then
  perform 1 from cars where id=new.car_id for update;
  if exists(select 1 from uc_investor_cars where car_id=new.car_id) then raise exception 'USE_INVESTOR_CAR_BILLS';end if;
 end if;
 return new;
end $$;

alter function uc_consignment_finance(text,text,jsonb) rename to uc_consignment_finance_before_undo;
create function public.uc_consignment_finance(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare adjusted boolean:=false;actor garage_building_staff;k uc_consignment_cases;cmd uc_consignment_commands;cid text;req text;new_terms text;bp integer;fixed bigint;old_ctx text;old_post text;jid text;
begin
 if p_action not in ('undo_approve','set_terms') then return uc_consignment_finance_before_undo(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor for share;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and actor.role='director',false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) x where not(x=any(case p_action when 'undo_approve' then array['carId','requestId'] else array['carId','expectedRevision','terms','dealerBasisPoints','fixedAmountCents','requestId'] end))) then raise exception 'INVALID';end if;
 cid:=p_data->>'carId';if coalesce(cid,'')!~'^[A-Za-z0-9_-]{1,100}$' then raise exception 'INVALID';end if;
 req:=p_data->>'requestId';if coalesce(req,'')!~'^[A-Za-z0-9_-]{16,80}$' then raise exception 'INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('company-trade-in-funding',0));perform pg_advisory_xact_lock(hashtextextended('consignment:'||p_actor||':'||req,0));
 select * into cmd from uc_consignment_commands where actor_id=p_actor and request_id=req;
 if found then if cmd.payload is distinct from jsonb_build_object('action',p_action,'data',p_data) then raise exception 'REQUEST_CHANGED';end if;return uc_consignment_view(cmd.car_id)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cmd.car_id),'journals','[]'::jsonb);end if;
 perform 1 from cars where id=cid for update;perform 1 from payments where car_id=cid order by id for update;
 select * into k from uc_consignment_cases where car_id=cid for update;
 if k.car_id is null then raise exception 'CONSIGNMENT_CASE_REQUIRED';end if;

 if p_action='set_terms' then
  if k.approved_at is not null then raise exception 'CONSIGNMENT_ALREADY_APPROVED';end if;
  if (uc_consignment_view(cid)->>'termsRevision') is distinct from p_data->>'expectedRevision' then raise exception 'SOURCE_CHANGED';end if;
  new_terms:=p_data->>'terms';
  if jsonb_typeof(p_data->'terms') is distinct from 'string' or new_terms not in ('fixed_amount','profit_split') then raise exception 'INVALID';end if;
  if new_terms='profit_split' then
   if p_data?'fixedAmountCents' or jsonb_typeof(p_data->'dealerBasisPoints') is distinct from 'number' or coalesce(p_data->>'dealerBasisPoints','')!~'^\d{1,5}$' or (p_data->>'dealerBasisPoints')::integer>10000 then raise exception 'CONSIGNMENT_PERCENT_REQUIRED';end if;
   bp:=(p_data->>'dealerBasisPoints')::integer;fixed:=k.fixed_cents;
  else
   if p_data?'dealerBasisPoints' or jsonb_typeof(p_data->'fixedAmountCents') is distinct from 'number' or coalesce(p_data->>'fixedAmountCents','')!~'^[1-9][0-9]{0,11}$' then raise exception 'INVALID';end if;
   bp:=null;fixed:=(p_data->>'fixedAmountCents')::bigint;
  end if;
  if new_terms=k.terms and bp is not distinct from k.dealer_basis_points and fixed=k.fixed_cents then raise exception 'NO_CORRECTION_CHANGE';end if;
  old_ctx:=current_setting('autodream.consignment_write',true);perform set_config('autodream.consignment_write',txid_current()::text||':'||cid,true);
  perform set_config('autodream.deal_edit',txid_current()::text||':'||cid,true);
  update uc_consignment_cases set terms=new_terms,dealer_basis_points=bp,fixed_cents=fixed where car_id=cid;
  perform set_config('autodream.deal_edit','',true);
  update cars set consignment=coalesce(consignment,'{}'::jsonb)||jsonb_build_object('terms',new_terms)||case when new_terms='profit_split' then jsonb_build_object('splitPercent',bp::numeric/100) else jsonb_build_object('fixedAmount',fixed::numeric/100) end where id=cid;
 else
  if k.approved_at is null then raise exception 'CONSIGNMENT_NOT_APPROVED';end if;
  jid:='uc:consign-close:'||cid;
  -- The dealer has been paid (or has paid us): too late.
  if exists(select 1 from payments p where p.id in (k.dealer_payment_id,k.recovery_payment_id) and (p.status<>'pending' or uc_company_paid_cents(p.id)>0)) then raise exception 'DEALER_ALREADY_PAID';end if;
  -- A bill was paid after Approve, or an approved amount was changed.
  if exists(select 1 from uc_consignment_bill_sources s join payments p on p.id=s.payment_id where s.car_id=cid and s.source_journal_id=jid and p.id is distinct from k.dealer_payment_id and (p.status<>'pending' or uc_company_paid_cents(p.id)>0)) then raise exception 'BILL_PAID_AFTER_APPROVE';end if;
  if to_regclass('public.uc_company_bill_adjustments') is not null then
   execute 'select exists(select 1 from uc_company_bill_adjustments where car_id=$1 and created_at>=$2)' into adjusted using cid,k.approved_at;
  end if;
  if adjusted or exists(select 1 from uc_consignment_settlement_adjustments where car_id=cid) then raise exception 'DEAL_ADJUSTED_AFTER_APPROVE';end if;
  if exists(select 1 from journal_entries j where j.car_id=cid and not coalesce(j.voided,false) and j.id<>jid and j.created_at>=k.approved_at and j.source_type in ('consignment_payout_paid','consignment_collection_received')) then raise exception 'DEALER_ALREADY_PAID';end if;

  old_ctx:=current_setting('autodream.consignment_write',true);perform set_config('autodream.consignment_write',txid_current()::text||':'||cid,true);
  perform set_config('autodream.deal_undo',txid_current()::text||':'||cid,true);
  old_post:=current_setting('autodream.uc_posting',true);perform set_config('autodream.uc_posting','on',true);
  delete from uc_consignment_bill_sources where car_id=cid and source_journal_id=jid;
  delete from uc_consignment_documents_to_follow where car_id=cid;
  update uc_consignment_cases set approved_at=null,approved_by=null,settlement=null,dealer_payment_id=null,recovery_payment_id=null where car_id=cid;
  delete from payments where id in (k.dealer_payment_id,k.recovery_payment_id);
  delete from journal_entries where id=jid;
  perform set_config('autodream.uc_posting',coalesce(old_post,''),true);
  perform set_config('autodream.deal_undo','',true);
  update cars set consignment_settlement=null where id=cid;
 end if;
 insert into uc_consignment_commands(actor_id,request_id,payload,car_id) values(p_actor,req,jsonb_build_object('action',p_action,'data',p_data),cid);
 perform set_config('autodream.consignment_write',coalesce(old_ctx,''),true);
 return uc_consignment_view(cid)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cid),'journals','[]'::jsonb);
end $$;
revoke all on function uc_consignment_finance_before_undo(text,text,jsonb),uc_consignment_finance(text,text,jsonb),uc_consignment_bill_source_guard(),uc_consignment_to_follow_guard(),uc_protect_financial_posting(),uc_consignment_case_fixed() from public,anon,authenticated,service_role;
grant execute on function uc_consignment_finance(text,text,jsonb) to service_role;
commit;

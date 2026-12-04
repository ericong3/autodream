-- Dealer deal (incoming consignment, deal open): the customer's bank paid the
-- loan straight to the dealer instead of to us. Example PPU7298: Toyota Capital
-- lent 74,800, kept 1,500 as its charge and paid LM Motor 73,300; we then paid
-- LM Motor only the rest of its 76,500 (3,200).
--
-- "Dealer took it" records that once:
--  * our loan line is cleared without any bank movement;
--  * the bank's charge becomes a cost on the car (a misc bill paid from the loan);
--  * the part the dealer received comes off what we owe the dealer, so the
--    approved dealer payout is only the rest (or the dealer owes us);
--  * a loan above our loan line is the customer's refund.
-- Books (no bank lines):
--   charge:   Dr acct-inv-own / Cr acct-ap                    (the cost, like any misc bill)
--             Dr acct-ap / Cr acct-ar                         (paid out of the loan)
--   dealer:   Dr acct-consign-clearing (what the dealer got)
--             Cr acct-ar (rest of the loan line) / Cr acct-customer-refunds (loan above the line)
-- At approval the dealer payout is the dealer's amount less what it already got.

begin;

create table public.uc_consignment_dealer_loans(
 car_id text primary key references uc_consignment_cases(car_id),
 loan_payment_id text not null unique references payments(id),
 loan_cents bigint not null check(loan_cents>0),
 line_cents bigint not null check(line_cents>0),
 charge_cents bigint not null check(charge_cents>=0),
 dealer_cents bigint not null check(dealer_cents>0),
 refund_cents bigint not null check(refund_cents>=0),
 charge_payment_id text unique references payments(id),
 refund_payment_id text references payments(id),
 charge_label text,
 taken_on date not null,
 recorded_by text not null references garage_building_staff(id),
 request_id text not null,
 payload jsonb not null,
 recorded_at timestamptz not null default now(),
 unique(recorded_by,request_id),
 check(loan_cents=charge_cents+dealer_cents and loan_cents=line_cents+refund_cents and charge_cents<=line_cents),
 check((charge_cents=0)=(charge_payment_id is null) and (refund_cents=0)=(refund_payment_id is null)));
create trigger uc_consignment_dealer_loans_fixed before update or delete on uc_consignment_dealer_loans for each row execute function uc_investor_immutable();
create trigger uc_consignment_dealer_loans_no_truncate before truncate on uc_consignment_dealer_loans execute function uc_investor_immutable();
alter table uc_consignment_dealer_loans enable row level security;
revoke all on uc_consignment_dealer_loans from public,anon,authenticated,service_role;

-- Paid wherever bills are checked: the loan line in full, the charge bill in full.
-- Replaced in place (same function) so the payments view keeps working.
create or replace function public.uc_company_paid_cents(p_payment text) returns bigint language sql stable security definer set search_path=public,pg_temp as $$
 select uc_company_paid_cents_before_deductions(p_payment)+coalesce((select sum(amount_cents) from uc_money_deductions where payment_id=p_payment),0)::bigint
  +coalesce((select sum(case when d.loan_payment_id=p_payment then d.line_cents else d.charge_cents end) from uc_consignment_dealer_loans d where d.loan_payment_id=p_payment or d.charge_payment_id=p_payment),0)::bigint $$;
create or replace function public.uc_company_has_bank_history(p_payment text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select uc_company_has_bank_history_before_deductions(p_payment) or exists(select 1 from uc_money_deductions where payment_id=p_payment)
  or exists(select 1 from uc_consignment_dealer_loans d where p_payment in (d.loan_payment_id,d.charge_payment_id,d.refund_payment_id)) $$;

-- The dealer payout: what the dealer is due, less what it already got from the bank.
alter function uc_consignment_cost_plan(text) rename to uc_consignment_cost_plan_before_dealer_loan;
create function public.uc_consignment_cost_plan(p_car text) returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare plan jsonb;held bigint;balance bigint;begin
 plan:=uc_consignment_cost_plan_before_dealer_loan(p_car);
 select dealer_cents into held from uc_consignment_dealer_loans where car_id=p_car;
 if held is null then return plan;end if;
 balance:=(plan->>'dealerBalanceCents')::bigint-held;
 return plan||jsonb_build_object('dealerHeldCents',held,'dealerBalanceCents',balance,'dealerPayableCents',greatest(0,balance),
  'dealerOwesCompanyCents',greatest(0,-balance),'sourceRevision',md5((plan->>'sourceRevision')||':dealer-held:'||held));
end $$;

-- Amended terms after approval keep the same deduction.
do $$ declare src text;patched text;begin
 src:=pg_get_functiondef('public.uc_consignment_adjustment_plan(text,jsonb)'::regprocedure);
 patched:=replace(src,'end-k.lender_cents;company:=','end-k.lender_cents-coalesce((select d.dealer_cents from uc_consignment_dealer_loans d where d.car_id=p_car),0);company:=');
 if patched=src then raise exception 'PATCH_NOT_APPLIED';end if;
 execute patched;
end $$;

-- The charge bill and the loan line carry their proof on the dealer-loan record (like
-- loan deductions): no bank slip exists, so neither is listed as missing a document.
do $$ declare src text;patched text;begin
 src:=pg_get_functiondef('public.uc_car_cases()'::regprocedure);
 patched:=replace(src,'not exists(select 1 from uc_money_deductions dd where dd.payment_id=p.id)',
  'not exists(select 1 from uc_money_deductions dd where dd.payment_id=p.id) and not exists(select 1 from uc_consignment_dealer_loans dl where p.id in (dl.charge_payment_id,dl.loan_payment_id))');
 if patched=src then raise exception 'PATCH_NOT_APPLIED';end if;
 execute patched;
end $$;
create or replace function public.uc_company_evidence(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare res jsonb;kept jsonb;before_n int;
begin
 res:=uc_company_evidence_before_deductions(p_actor,p_action,p_data);
 if p_action<>'missing' or jsonb_typeof(res->'items') is distinct from 'array' then return res;end if;
 before_n:=jsonb_array_length(res->'items');
 select coalesce(jsonb_agg(x order by o),'[]'::jsonb) into kept from jsonb_array_elements(res->'items') with ordinality t(x,o)
  where not exists(select 1 from uc_money_deductions d where d.payment_id=x->>'paymentId')
   and not exists(select 1 from uc_consignment_dealer_loans dl where dl.charge_payment_id=x->>'paymentId');
 return res||jsonb_build_object('items',kept,'total',greatest(0,(res->>'total')::int-(before_n-jsonb_array_length(kept))));
end $$;

-- The deal view shows it.
alter function uc_consignment_view(text) rename to uc_consignment_view_before_dealer_loan;
create function public.uc_consignment_view(p_car text) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select uc_consignment_view_before_dealer_loan(p_car)||jsonb_build_object('dealerLoan',(select jsonb_build_object('loanCents',d.loan_cents,'lineCents',d.line_cents,
  'chargeCents',d.charge_cents,'dealerCents',d.dealer_cents,'refundCents',d.refund_cents,'chargeLabel',d.charge_label,'takenOn',d.taken_on,
  'recordedByName',(select name from garage_building_staff where id=d.recorded_by),'recordedAt',d.recorded_at) from uc_consignment_dealer_loans d where d.car_id=p_car)) $$;

-- The action: "Dealer took it" (Director only, deal open and not yet approved).
alter function uc_consignment_finance(text,text,jsonb) rename to uc_consignment_finance_before_dealer_loan;
create function public.uc_consignment_finance(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;k uc_consignment_cases;loan payments;dl uc_consignment_dealer_loans;req text;cid text;day date;
 loan_cents bigint;charge bigint;line bigint;dealer bigint;refund bigint;rest bigint;n int;label text;misc_id text;charge_id text;refund_id text;lines jsonb;old_ctx text;
begin
 if p_action<>'dealer_took_loan' then return uc_consignment_finance_before_dealer_loan(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor for share;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and actor.role='director',false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) x where x not in ('carId','loanCents','chargeCents','chargeLabel','takenOn','requestId')) then raise exception 'INVALID';end if;
 cid:=p_data->>'carId';req:=p_data->>'requestId';
 if coalesce(cid,'')!~'^[A-Za-z0-9_-]{1,100}$' or coalesce(req,'')!~'^[A-Za-z0-9_-]{16,80}$'
  or jsonb_typeof(p_data->'loanCents') is distinct from 'number' or coalesce(p_data->>'loanCents','')!~'^[1-9][0-9]{0,11}$'
  or jsonb_typeof(p_data->'chargeCents') is distinct from 'number' or coalesce(p_data->>'chargeCents','')!~'^(0|[1-9][0-9]{0,11})$'
  or jsonb_typeof(p_data->'takenOn') is distinct from 'string' or coalesce(p_data->>'takenOn','')!~'^\d{4}-\d{2}-\d{2}$'
  or p_data?'chargeLabel' and (jsonb_typeof(p_data->'chargeLabel') is distinct from 'string' or length(trim(p_data->>'chargeLabel')) not between 1 and 120 or p_data->>'chargeLabel'~'[[:cntrl:]]') then raise exception 'INVALID';end if;
 day:=(p_data->>'takenOn')::date;
 if day>(now() at time zone 'Asia/Kuala_Lumpur')::date or day<'2020-01-01' then raise exception 'INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('company-trade-in-funding',0));
 perform pg_advisory_xact_lock(hashtextextended('consignment:'||p_actor||':'||req,0));
 -- The same request twice gives the same answer.
 select * into dl from uc_consignment_dealer_loans where recorded_by=p_actor and request_id=req;
 if found then
  if dl.payload is distinct from p_data then raise exception 'REQUEST_CHANGED';end if;
  return uc_consignment_view(dl.car_id)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=dl.car_id),'journals','[]'::jsonb);
 end if;
 perform 1 from cars where id=cid for update;perform 1 from payments where car_id=cid order by id for update;
 select * into k from uc_consignment_cases where car_id=cid for update;
 if k.car_id is null then raise exception 'CONSIGNMENT_CASE_REQUIRED';end if;
 if k.approved_at is not null then raise exception 'CONSIGNMENT_ALREADY_APPROVED';end if;
 if exists(select 1 from uc_consignment_dealer_loans where car_id=cid) then raise exception 'DEALER_LOAN_ALREADY_SAVED';end if;
 select * into loan from payments where id=k.loan_payment_id for update;
 if loan.id is null or loan.type is distinct from 'loan_disbursement' or loan.status is distinct from 'pending' or coalesce((to_jsonb(loan)->>'obligation_replaced')::boolean,false) then raise exception 'LOAN_PAYMENT_REQUIRED';end if;
 line:=coalesce(uc_commission_cents(to_jsonb(loan)->'amount'),0);
 -- Not if any of the loan already came to us.
 if line<=0 or uc_company_paid_cents(loan.id)<>0 or exists(select 1 from uc_money_deduction_sets s where s.loan_payment_id=loan.id)
  or exists(select 1 from uc_money_received m where m.car_id=cid and m.state='to_match' and m.amount_cents=line and not exists(select 1 from uc_money_deduction_sets s where s.money_id=m.id)) then raise exception 'LOAN_MONEY_ALREADY_SAVED';end if;
 loan_cents:=(p_data->>'loanCents')::bigint;charge:=(p_data->>'chargeCents')::bigint;
 if loan_cents<line then raise exception 'LOAN_LESS_THAN_LINE';end if;
 refund:=loan_cents-line;dealer:=loan_cents-charge;rest:=line-charge;
 if dealer<=0 or rest<0 or refund>k.revenue_cents then raise exception 'INVALID';end if;
 -- A loan above our loan line is the customer's refund (one refund line only).
 if refund>0 then
  if exists(select 1 from payments where car_id=cid and type='customer_refund' and (status<>'pending' or uc_company_paid_cents(id)>0)) then raise exception 'REFUND_REVIEW_REQUIRED';end if;
  select count(*),min(id) into n,refund_id from payments where car_id=cid and type='customer_refund' and not coalesce((to_jsonb(payments)->>'obligation_replaced')::boolean,false);
  if n>1 or n=1 and (select uc_commission_cents(to_jsonb(p)->'amount') from payments p where id=refund_id) is distinct from refund then raise exception 'REFUND_REVIEW_REQUIRED';end if;
 end if;

 old_ctx:=current_setting('autodream.consignment_write',true);
 perform set_config('autodream.consignment_write',txid_current()::text||':'||cid,true);
 if refund>0 and refund_id is null then
  refund_id:='consign-dealer-loan-refund:'||cid;
  insert into payments(id,type,car_id,recipient_type,recipient_id,recipient_name,amount,description,status,created_at)
   values(refund_id,'customer_refund',cid,'customer',k.customer_id,coalesce((select to_jsonb(s)->>'name' from customers s where s.id=k.customer_id),'Customer'),refund::numeric/100,'Refund to the customer: bank loan above the deal','pending',now());
 end if;
 -- The bank's charge: a cost on the car, paid out of the loan.
 if charge>0 then
  label:=coalesce(nullif(trim(p_data->>'chargeLabel'),''),'Loan charge');
  misc_id:='dealer-loan-'||replace(gen_random_uuid()::text,'-','');charge_id:='pay-'||misc_id;
  update cars set misc_costs=coalesce(nullif(misc_costs,'null'::jsonb),'[]'::jsonb)||jsonb_build_array(jsonb_build_object('id',misc_id,'description',label,'amount',charge::numeric/100,
   'category','Bank fee','merchant','Loan deduction','createdAt',now(),'createdBy',p_actor,'loanDeduction',true,'dealerTook',true)) where id=cid;
  insert into payments(id,type,car_id,misc_cost_id,recipient_type,recipient_id,recipient_name,amount,description,status,created_at)
   values(charge_id,'misc_cost',cid,misc_id,'merchant','loan-deduction','Loan deduction',charge::numeric/100,label,'pending',now());
  insert into journal_entries(id,date,description,lines,source_type,source_id,car_id,created_by) values('dealer-loan-cost:'||charge_id,day,'Bank loan charge: '||label,
   jsonb_build_array(jsonb_build_object('accountId','acct-inv-own','debit',charge::numeric/100,'credit',0),jsonb_build_object('accountId','acct-ap','debit',0,'credit',charge::numeric/100)),'misc_cost',charge_id,cid,p_actor);
 end if;
 insert into uc_consignment_dealer_loans(car_id,loan_payment_id,loan_cents,line_cents,charge_cents,dealer_cents,refund_cents,charge_payment_id,refund_payment_id,charge_label,taken_on,recorded_by,request_id,payload)
  values(cid,loan.id,loan_cents,line,charge,dealer,refund,charge_id,case when refund>0 then refund_id end,label,day,p_actor,req,p_data);
 if charge>0 then
  perform set_config('autodream.company_bank_payment',txid_current()::text||':'||charge_id,true);
  -- Paid from the loan money: its proof is the dealer-loan record, not a bank slip.
  perform set_config('autodream.loan_deduction',txid_current()::text||':'||charge_id,true);
  insert into journal_entries(id,date,description,lines,source_type,source_id,car_id,created_by) values('dealer-loan-paid:'||charge_id,day,'Paid from the loan money: '||label,
   jsonb_build_array(jsonb_build_object('accountId','acct-ap','debit',charge::numeric/100,'credit',0),jsonb_build_object('accountId','acct-ar','debit',0,'credit',charge::numeric/100)),'misc_cost_paid',charge_id,cid,p_actor);
  update payments set status='transferred',transferred_at=(day::text||'T12:00:00+08:00')::timestamptz,transferred_by=p_actor where id=charge_id;
 end if;
 lines:=jsonb_build_array(jsonb_build_object('accountId','acct-consign-clearing','debit',dealer::numeric/100,'credit',0));
 if rest>0 then lines:=lines||jsonb_build_array(jsonb_build_object('accountId','acct-ar','debit',0,'credit',rest::numeric/100));end if;
 if refund>0 then lines:=lines||jsonb_build_array(jsonb_build_object('accountId','acct-customer-refunds','debit',0,'credit',refund::numeric/100));end if;
 perform uc_post_journal('consign-dealer-loan:'||cid,day,'Bank loan paid straight to the dealer; no bank movement',cid,p_actor,lines);
 perform set_config('autodream.company_bank_payment',txid_current()::text||':'||loan.id,true);
 perform set_config('autodream.loan_deduction',txid_current()::text||':'||loan.id,true);
 update payments set status='transferred',transferred_at=(day::text||'T12:00:00+08:00')::timestamptz,transferred_by=p_actor where id=loan.id;
 perform set_config('autodream.company_bank_payment','',true);perform set_config('autodream.loan_deduction','',true);
 update cars set money_received=true,disbursement_status='disbursed',disbursement_amount=loan_cents::numeric/100,disbursement_date=coalesce(disbursement_date::text,day::text) where id=cid;
 perform set_config('autodream.consignment_write',coalesce(old_ctx,''),true);
 return uc_consignment_view(cid)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cid),
  'journals',coalesce((select jsonb_agg(to_jsonb(j) order by j.id) from journal_entries j where j.car_id=cid and (j.id='uc:consign-dealer-loan:'||cid or j.id in ('dealer-loan-cost:'||charge_id,'dealer-loan-paid:'||charge_id))),'[]'::jsonb));
end $$;

revoke all on function uc_consignment_cost_plan_before_dealer_loan(text),uc_consignment_cost_plan(text),uc_consignment_view_before_dealer_loan(text),uc_consignment_view(text),
 uc_consignment_finance_before_dealer_loan(text,text,jsonb),uc_consignment_finance(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_consignment_finance(text,text,jsonb) to service_role;
-- The payments view calls these as service_role (kept after the in-place replace).
grant execute on function uc_company_paid_cents(text),uc_commission_cents(jsonb) to service_role;

notify pgrst,'reload schema';
commit;

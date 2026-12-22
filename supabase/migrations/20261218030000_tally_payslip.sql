-- Tally money out = Pay: a salary bank line pays the person's payslip on the bank date.
-- Staff pay (salary, allowance, commission, intake, sourcing; also director pay) is now paid by
-- Tally like any bill: books pay owed / bank, the pay line marked paid (part paid if the payslip
-- is paid in two transfers). One person per bank line. A campaign bonus is still paid in Payroll.
-- Payroll Unlock and director pay Undo are refused once Tally paid any part.
begin;

create or replace function public.uc_tally_out_pay(p_answer uuid,p_actor text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare t uc_tally_out;ln bank_transactions;x jsonb;bid text;c bigint;pay payments;car cars;b uc_investor_banks;nb int;early boolean;
 owed bigint;paid bigint;amt bigint;counter text;src_type text;bank_acct text;r uc_tally_out_pays;sold boolean;mid text;setp boolean;
begin
 select * into t from uc_tally_out where id=p_answer;
 if t.id is null or t.undone_at is not null or t.kind<>'car' then return;end if;
 select * into ln from bank_transactions where id=t.line_id;
 select count(*) into nb from uc_investor_banks;
 if nb>1 then raise exception 'TALLY_BANK_UNCLEAR';end if;
 select * into b from uc_investor_banks limit 1;
 early:=b.id is not null and ln.txn_date<b.opening_date;
 bank_acct:=case when b.id is null then 'acct-bank-operating' when early then 'acct-opening-review' else 'acct-bank-uc-'||md5('bank:'||b.id::text) end;
 for x in select * from jsonb_array_elements(t.bills) loop
  bid:=x->>'id';c:=(x->>'cents')::bigint;
  if bid like 'buy:%' then continue;end if;
  if bid like 'cost:%' or bid like 'rep:%' then
   if bid like 'cost:%' then
    mid:=substr(bid,6);
    select c2.* into car from cars c2 where exists(select 1 from jsonb_array_elements(coalesce(nullif(c2.misc_costs,'null'::jsonb),'[]'::jsonb)) m where m->>'id'=mid) limit 1;
   else mid:=null;
    select c2.* into car from cars c2 join repairs rp on rp.car_id=c2.id where rp.id=substr(bid,5);
   end if;
   if car.id is null then raise exception 'BILL_NOT_FOUND';end if;
   perform 1 from cars where id=car.id for update;
   if exists(select 1 from uc_investor_cars where car_id=car.id) or car.investor_id is not null or coalesce(to_jsonb(car)->>'investor_tagged','false')='true' then raise exception 'TALLY_INVESTOR_CAR';end if;
   sold:=car.status in ('delivered','sold');
   setp:=bid like 'cost:%' and exists(select 1 from jsonb_array_elements(coalesce(nullif(car.misc_costs,'null'::jsonb),'[]'::jsonb)) m where m->>'id'=mid and not (m ? 'paidOn'));
   insert into uc_tally_out_pays(answer_id,kind,ref_id,car_id,amount_cents,paid_on,bank_id,before_opening,journal_id,set_paid_on,created_by)
    values(t.id,'cost',bid,car.id,c,ln.txn_date,b.id,early,'tally-pay:'||gen_random_uuid()::text,setp,p_actor) returning * into r;
   perform set_config('autodream.company_bank_payment',txid_current()::text||':'||substr(bid,strpos(bid,':')+1),true);
   insert into journal_entries(id,date,description,lines,source_type,source_id,car_id,created_by)
    values(r.journal_id,ln.txn_date,'Car cost paid (bank '||to_char(ln.txn_date,'DD Mon YYYY')||')',jsonb_build_array(
     jsonb_build_object('accountId',case when sold then 'acct-cogs-own' else 'acct-inv-own' end,'debit',c::numeric/100,'credit',0),
     jsonb_build_object('accountId',bank_acct,'debit',0,'credit',c::numeric/100)),'tally_cost',substr(bid,strpos(bid,':')+1),car.id,p_actor);
   perform set_config('autodream.company_bank_payment','',true);
   -- A car cost is marked paid on the bank date (so no bill is made for it later).
   -- (set_paid_on remembers it, so Undo takes the paid date off again.)
   if setp then
    update cars set misc_costs=(select jsonb_agg(case when e->>'id'=mid then e||jsonb_build_object('paidOn',ln.txn_date::text,'tallyLineId',ln.id) else e end order by o)
      from jsonb_array_elements(coalesce(nullif(misc_costs,'null'::jsonb),'[]'::jsonb)) with ordinality q(e,o)) where id=car.id;
   end if;
   if b.id is not null and not early then
    insert into uc_bank_movements(bank_id,amount_cents,paid_on,bank_reference,source_kind,source_id,recorded_by) values(b.id,-c,ln.txn_date,'tally:'||r.id::text,'tally_pay',r.id,p_actor);
   end if;
   continue;
  end if;
  -- A bill in the app.
  select * into pay from payments where id=bid for update;
  if pay.id is null then raise exception 'BILL_NOT_FOUND';end if;
  if pay.status is distinct from 'pending' then continue;end if;                 -- already paid: link only
  -- Staff pay is paid too (the payslip). A campaign bonus is settled in Payroll.
  if pay.type='campaign_bonus' then raise exception 'BONUS_PAY_IN_PAYROLL';end if;
  -- One payslip per bank line: staff pay for one person only.
  if (uc_company_payroll_type(pay.type) or pay.type in ('salesman_commission','intake_bonus','source_commission') and pay.recipient_type='user')
   and exists(select 1 from uc_tally_out_pays x join payments q on q.id=x.payment_id where x.answer_id=t.id and x.undone_at is null and q.recipient_type='user' and q.recipient_id is distinct from pay.recipient_id) then raise exception 'ONE_PERSON_PER_LINE';end if;
  if pay.type not in ('source_commission','repair','misc_cost','expense_claim','purchase_settlement','customer_refund','consignment_payout','salary','allowance','salesman_commission','intake_bonus') then continue;end if;
  if coalesce((to_jsonb(pay)->>'obligation_replaced')::boolean,false) then continue;end if;
  if exists(select 1 from uc_investor_cars where car_id=pay.car_id) or exists(select 1 from cars c2 where c2.id=pay.car_id and (c2.investor_id is not null or coalesce(to_jsonb(c2)->>'investor_tagged','false')='true')) or pay.id like 'uc_commission_%' then raise exception 'TALLY_INVESTOR_CAR';end if;
  if pay.type in ('consignment_payout','purchase_settlement') and exists(select 1 from cars c2 where c2.id=pay.car_id and (c2.consignment is not null and c2.consignment<>'null'::jsonb or c2.outgoing_consignment is not null and c2.outgoing_consignment<>'null'::jsonb)) and not uc_consignment_payment_allowed(pay.id) then raise exception 'PAYMENT_WORKFLOW_REQUIRED';end if;
  if uc_consignment_payment_needs_review(pay.id) then raise exception 'CONSIGNMENT_COST_CORRECTION_REQUIRED';end if;
  if pay.type='expense_claim' and pay.claim_confirmed_by is null then raise exception 'CLAIM_NOT_APPROVED';end if;
  owed:=coalesce(uc_commission_cents(to_jsonb(pay)->'amount'),0);paid:=uc_company_paid_cents(pay.id);
  amt:=least(c,owed-paid);
  if amt<=0 then continue;end if;
  if uc_consignment_bill_limit(pay.id) is not null and paid+amt>uc_consignment_bill_limit(pay.id) then raise exception 'PAYMENT_EXCEEDS_BALANCE';end if;
  counter:=case when pay.type='customer_refund' then 'acct-customer-refunds' else 'acct-ap' end;
  insert into uc_tally_out_pays(answer_id,kind,ref_id,payment_id,car_id,amount_cents,paid_on,bank_id,before_opening,journal_id,set_status,created_by)
   values(t.id,'bill',bid,pay.id,pay.car_id,amt,ln.txn_date,b.id,early,'tally-pay:'||gen_random_uuid()::text,paid+amt>=owed,p_actor) returning * into r;
  perform set_config('autodream.company_bank_payment',txid_current()::text||':'||pay.id,true);
  perform set_config('autodream.tally_pay',txid_current()::text||':'||pay.id,true);
  insert into journal_entries(id,date,description,lines,source_type,source_id,car_id,created_by)
   values(r.journal_id,ln.txn_date,'Paid (bank '||to_char(ln.txn_date,'DD Mon YYYY')||'): '||coalesce(pay.recipient_name,pay.id),jsonb_build_array(
    jsonb_build_object('accountId',counter,'debit',amt::numeric/100,'credit',0),jsonb_build_object('accountId',bank_acct,'debit',0,'credit',amt::numeric/100)),pay.type||'_paid',pay.id,pay.car_id,p_actor);
  if r.set_status then
   update payments set status='transferred',transferred_at=(ln.txn_date::text||'T12:00:00+08:00')::timestamptz,transferred_by=p_actor where id=pay.id;
  end if;
  perform set_config('autodream.company_bank_payment','',true);
  perform set_config('autodream.tally_pay','',true);
  if b.id is not null and not early then
   insert into uc_bank_movements(bank_id,amount_cents,paid_on,bank_reference,source_kind,source_id,recorded_by) values(b.id,-amt,ln.txn_date,'tally:'||r.id::text,'tally_pay',r.id,p_actor);
  end if;
 end loop;
end $$;


-- Payroll Unlock: refused once anyone in the month is paid (Tally included).
create or replace function public.payroll_month_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare paid boolean := false;
begin
 if tg_op = 'UPDATE' then raise exception 'PAYROLL_SAVED_CANNOT_CHANGE'; end if;
 if exists(select 1 from payments p where p.id = any(old.payment_ids) and p.status = 'transferred') then paid := true; end if;
 if not paid and exists(select 1 from uc_company_bank_allocations a where a.payment_id = any(old.payment_ids)) then paid := true; end if;
 if not paid and exists(select 1 from uc_tally_out_pays x where x.payment_id = any(old.payment_ids) and x.undone_at is null) then paid := true; end if;
 if paid then raise exception 'PAYROLL_PAID'; end if;
 return old;
end $$;

-- Director pay Undo: refused once its pay line is paid (Tally included).
create or replace function public.director_pay_line_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare paid boolean := old.status = 'transferred';
begin
 -- Kept from 12 Dec (director allowance): the allowance line is guarded too.
 if not exists(select 1 from director_fees f where (f.payment_id = old.id or f.allowance_payment_id = old.id) and f.confirmed_at is not null) then return old; end if;
 if not paid then paid := exists(select 1 from uc_company_bank_allocations a where a.payment_id = old.id)
   or exists(select 1 from uc_tally_out_pays x where x.payment_id = old.id and x.undone_at is null); end if;
 if paid then raise exception 'DIRECTOR_PAY_PAID'; end if;
 return old;
end $$;

revoke all on function public.uc_tally_out_pay(uuid,text),public.payroll_month_guard(),public.director_pay_line_guard() from public,anon,authenticated,service_role;
notify pgrst, 'reload schema';
commit;

-- Check: should say true.
select 'tally pay staff' as what, pg_get_functiondef('public.uc_tally_out_pay(uuid,text)'::regprocedure) like '%ONE_PERSON_PER_LINE%'
 and pg_get_functiondef('public.director_pay_line_guard()'::regprocedure) like '%allowance_payment_id%' as ok;

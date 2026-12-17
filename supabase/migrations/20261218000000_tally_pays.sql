-- Tally money out = paid. When the Director ticks a bill against a bank line, the bill is paid
-- on the bank date, right there:
--  * a bill in the app (payments row): paid by that amount (status 'transferred' once fully
--    paid), books entry Accounts payable / bank. Before the bank's opening date the credit goes
--    to "Opening balance waiting for review" (no bank money moves twice), like "Paid before".
--    From the opening date the bank balance goes down too (a bank movement).
--  * a cost on the car with no bill (cost:<id>) or a finished repair with no bill (rep:<id>):
--    books entry car cost (stock, or cost of sales once sold) / bank. A car cost is marked paid
--    on that date, so a bill is never made for it later.
--  * the car price (buy:) and staff pay (payslip) are only linked, not paid here.
--  * a bill already paid is only linked; never paid twice.
-- Undo in Tally takes it all back: books entries cancelled, the bill not paid again, the bank
-- movement removed, the car cost's paid date removed. Nothing is left half done (one transaction).
-- The bank line is the proof, so no slip upload is needed for a Tally payment.
begin;

create table public.uc_tally_out_pays(
 id uuid primary key default gen_random_uuid(),
 answer_id uuid not null references uc_tally_out(id),
 kind text not null check (kind in ('bill','cost')),
 ref_id text not null check (length(ref_id) between 1 and 180),
 payment_id text references payments(id),
 car_id text,
 amount_cents bigint not null check (amount_cents between 1 and 1000000000000),
 paid_on date not null,
 bank_id uuid references uc_investor_banks(id),
 before_opening boolean not null,
 journal_id text not null unique,
 set_status boolean not null default false,
 set_paid_on boolean not null default false,
 created_by text not null references garage_building_staff(id),
 created_at timestamptz not null default now(),
 undone_by text references garage_building_staff(id),
 undone_at timestamptz,
 check ((kind='bill')=(payment_id is not null))
);
create index uc_tally_out_pays_answer on uc_tally_out_pays(answer_id);
create index uc_tally_out_pays_payment on uc_tally_out_pays(payment_id) where undone_at is null;
alter table public.uc_tally_out_pays enable row level security;
revoke all on public.uc_tally_out_pays from public,anon,authenticated,service_role;
create function public.uc_tally_out_pays_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare a jsonb:=to_jsonb(new);b jsonb:=to_jsonb(old);r text[]:=array['undone_by','undone_at'];
begin
 if tg_op='UPDATE' and old.undone_at is null and new.undone_at is not null and new.undone_by is not null and (a-r)=(b-r) then return new;end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;
create trigger uc_tally_out_pays_fixed before update or delete on uc_tally_out_pays for each row execute function uc_tally_out_pays_guard();
create trigger uc_tally_out_pays_no_truncate before truncate on uc_tally_out_pays execute function uc_investor_immutable();

-- A Tally payment counts as paid everywhere bills are checked, and keeps the bill fixed.
create or replace function public.uc_company_paid_cents(p_payment text) returns bigint language sql stable security definer set search_path=public,pg_temp as $$
 select uc_company_paid_cents_before_deductions(p_payment)+coalesce((select sum(amount_cents) from uc_money_deductions where payment_id=p_payment),0)::bigint
  +coalesce((select sum(case when d.loan_payment_id=p_payment then d.line_cents else d.charge_cents end) from uc_consignment_dealer_loans d where d.loan_payment_id=p_payment or d.charge_payment_id=p_payment),0)::bigint
  +coalesce((select sum(amount_cents) from uc_tally_out_pays where payment_id=p_payment and undone_at is null),0)::bigint $$;
create or replace function public.uc_company_has_bank_history(p_payment text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select uc_company_has_bank_history_before_deductions(p_payment) or exists(select 1 from uc_money_deductions where payment_id=p_payment)
  or exists(select 1 from uc_consignment_dealer_loans d where p_payment in (d.loan_payment_id,d.charge_payment_id,d.refund_payment_id))
  or exists(select 1 from uc_tally_out_pays where payment_id=p_payment and undone_at is null) $$;

-- The bank line is the proof of a Tally payment: only the status change made by Tally itself
-- skips the slip / invoice check. Everything else is checked as before.
create or replace function public.uc_company_payment_evidence() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare claiming boolean:=new.claim_confirmed_by is not null; paying boolean:=new.status='transferred';
 st text[]:=array['status','transferred_at','transferred_by'];
begin
 if tg_op='UPDATE' and current_setting('autodream.tally_pay',true)=txid_current()::text||':'||new.id
  and (to_jsonb(new)-st)=(to_jsonb(old)-st) then return new;end if;
 if tg_op='UPDATE' then
  if old.status='transferred' and new.status is distinct from old.status and exists(select 1 from uc_company_payment_documents d where d.payment_id=old.id and d.state='confirmed') and not uc_consignment_bill_correction_allowed(to_jsonb(old),to_jsonb(new)) then raise exception 'EVIDENCE_REVIEW_REQUIRED';end if;
  if (new.id,new.type,new.amount,new.recipient_type,new.recipient_id,new.car_id) is distinct from (old.id,old.type,old.amount,old.recipient_type,old.recipient_id,old.car_id)
   and exists(select 1 from uc_company_payment_documents d where d.payment_id=old.id and d.state='confirmed') and not uc_consignment_bill_correction_allowed(to_jsonb(old),to_jsonb(new)) then raise exception 'EVIDENCE_REVIEW_REQUIRED';end if;
  -- Only a new transition is checked: earlier history is left as it was.
  claiming:=claiming and old.claim_confirmed_by is null;
  paying:=paying and old.status is distinct from 'transferred';
 end if;
 if coalesce(claiming,false) and not exists(select 1 from uc_company_payment_documents d where d.payment_id=new.id and d.kind='invoice' and d.state='confirmed') and uc_supplier_adjustment_invoice(new.id) is null then raise exception 'SUPPLIER_INVOICE_REQUIRED';end if;
 if coalesce(paying,false) then
  if uc_company_invoice_type(new.type) and not exists(select 1 from uc_company_payment_documents d where d.payment_id=new.id and d.kind='invoice' and d.state='confirmed') and uc_supplier_adjustment_invoice(new.id) is null then raise exception 'SUPPLIER_INVOICE_REQUIRED';end if;
  if not exists(select 1 from uc_company_payment_documents d where d.payment_id=new.id and d.kind='payment' and d.state='confirmed') then raise exception 'PAYMENT_RECEIPT_REQUIRED';end if;
 end if;
 return new;
end $$;

-- Bank movements stay fixed, except the ones removed by an Undo (money in, or a Tally payment).
alter table uc_bank_movements drop constraint uc_bank_source_kind;
alter table uc_bank_movements add constraint uc_bank_source_kind check(source_kind in ('investor','company','company_receipt','money_received','tally_pay'));
create or replace function public.uc_bank_movement_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if tg_op='DELETE' and old.source_kind='money_received' and current_setting('autodream.money_undo',true)=txid_current()::text||':'||old.source_id::text then return old;end if;
 if tg_op='DELETE' and old.source_kind='tally_pay' and current_setting('autodream.tally_undo',true)=txid_current()::text||':'||old.source_id::text then return old;end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;

-- Pays every bill of one answer (called right after it is saved, same transaction).
create function public.uc_tally_out_pay(p_answer uuid,p_actor text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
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
  if uc_company_payroll_type(pay.type) or pay.type in ('salesman_commission','intake_bonus','source_commission') and pay.recipient_type='user' then continue;end if; -- staff pay: payslip
  if pay.type not in ('source_commission','repair','misc_cost','expense_claim','purchase_settlement','customer_refund','consignment_payout') then continue;end if;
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

-- Takes back every Tally payment of one answer (Undo).
create function public.uc_tally_out_unpay(p_answer uuid,p_actor text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare r uc_tally_out_pays;pay payments;mid text;
begin
 for r in select * from uc_tally_out_pays where answer_id=p_answer and undone_at is null order by created_at,id for update loop
  perform set_config('autodream.company_bank_payment',txid_current()::text||':'||coalesce(r.payment_id,substr(r.ref_id,strpos(r.ref_id,':')+1)),true);
  update journal_entries set voided=true,voided_by=p_actor,voided_at=now(),void_reason='Tally answer undone' where id=r.journal_id and not coalesce(voided,false);
  if r.kind='bill' then
   select * into pay from payments where id=r.payment_id for update;
   if r.set_status and pay.status='transferred' then
    perform set_config('autodream.tally_pay',txid_current()::text||':'||pay.id,true);
    update payments set status='pending',transferred_at=null,transferred_by=null where id=pay.id;
    perform set_config('autodream.tally_pay','',true);
   end if;
  elsif r.set_paid_on then
   mid:=substr(r.ref_id,6);
   update cars set misc_costs=(select jsonb_agg(case when e->>'id'=mid and e->>'paidOn'=r.paid_on::text then e-'paidOn'-'tallyLineId' else e end order by o)
     from jsonb_array_elements(coalesce(nullif(misc_costs,'null'::jsonb),'[]'::jsonb)) with ordinality q(e,o)) where id=r.car_id;
  end if;
  perform set_config('autodream.company_bank_payment','',true);
  perform set_config('autodream.tally_undo',txid_current()::text||':'||r.id::text,true);
  delete from uc_bank_movements where source_kind='tally_pay' and source_id=r.id;
  perform set_config('autodream.tally_undo','',true);
  update uc_tally_out_pays set undone_by=p_actor,undone_at=now() where id=r.id;
 end loop;
end $$;

-- What changed, so the app can show it at once.
create function public.uc_tally_out_changes(p_answer uuid) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object(
  'payments',coalesce((select jsonb_agg(to_jsonb(p)||jsonb_build_object('bank_paid_cents',uc_company_paid_cents(p.id))) from payments p where p.id in (select payment_id from uc_tally_out_pays where answer_id=p_answer)),'[]'::jsonb),
  'journals',coalesce((select jsonb_agg(to_jsonb(j)) from journal_entries j where j.id in (select journal_id from uc_tally_out_pays where answer_id=p_answer)),'[]'::jsonb),
  'cars',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'misc_costs',c.misc_costs)) from cars c where c.id in (select car_id from uc_tally_out_pays where answer_id=p_answer and kind='cost')),'[]'::jsonb)) $$;

-- The Tally action: save / undo as before, and pay / take back in the same transaction.
alter function public.uc_tally_out_action(text,text,jsonb) rename to uc_tally_out_action_link;
create function public.uc_tally_out_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare res jsonb;aid uuid;
begin
 res:=uc_tally_out_action_link(p_actor,p_action,p_data);
 if p_action='out_mark' then
  aid:=(res->'answer'->>'id')::uuid;
  perform uc_tally_out_pay(aid,p_actor);
  return res||uc_tally_out_changes(aid);
 elsif p_action='out_undo' then
  aid:=(res->>'id')::uuid;
  perform uc_tally_out_unpay(aid,p_actor);
  return res||uc_tally_out_changes(aid);
 end if;
 return res;
end $$;

revoke all on function public.uc_tally_out_pay(uuid,text),public.uc_tally_out_unpay(uuid,text),public.uc_tally_out_changes(uuid),public.uc_tally_out_action_link(text,text,jsonb),public.uc_tally_out_action(text,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.uc_company_payment_evidence(),public.uc_bank_movement_guard(),public.uc_tally_out_pays_guard() from public,anon,authenticated,service_role;
grant execute on function public.uc_tally_out_action(text,text,jsonb),public.uc_company_paid_cents(text) to service_role;
notify pgrst, 'reload schema';
commit;

-- Check: should say true.
select 'tally pays' as what, to_regclass('public.uc_tally_out_pays') is not null and exists(select 1 from pg_proc where proname='uc_tally_out_action_link') as ok;

-- Undo money received (Director only). For money saved by mistake, e.g.
-- "Disbursed" pressed too fast. One Undo puts things back:
--  * the money record and its bank line are removed, so the bank total and
--    the bank reference are as before (the same reference can be saved again);
--  * its books entry is cancelled (voided): it stays as history but no longer
--    counts anywhere in the books, bank check or totals;
--  * the bank loan line made by the same "Disbursed" press (pending, nothing
--    paid on it, made in the 15 minutes before the money) is removed;
--  * the car goes back to "Awaiting disbursement" when nothing else says the
--    money is in.
-- A full copy of what was removed is kept in uc_money_received_undone.
-- Not allowed: money already matched, money with loan deductions, money that
-- came from a salesman's payment claim, money with an admin note on it.
begin;
do $$ begin
 if to_regprocedure('public.uc_money_received_action(text,text,jsonb)') is null or to_regclass('public.uc_money_deduction_sets') is null
  or to_regclass('public.uc_payment_claims') is null or to_regclass('public.uc_doc_returns') is null or to_regclass('public.uc_consignment_dealer_loans') is null
  or to_regclass('public.uc_company_bank_receipts') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

create table public.uc_money_received_undone(
 money_id uuid primary key,
 car_id text not null references cars(id),
 money jsonb not null,
 bank_movement jsonb,
 journal_id text,
 loan_payment jsonb,
 car_before jsonb not null,
 car_reset boolean not null,
 reason text not null check(length(reason) between 1 and 300),
 undone_by text not null references garage_building_staff(id),
 undone_at timestamptz not null default now());
create index uc_money_received_undone_car on uc_money_received_undone(car_id);
create trigger uc_money_received_undone_fixed before update or delete on uc_money_received_undone for each row execute function uc_investor_immutable();
create trigger uc_money_received_undone_no_truncate before truncate on uc_money_received_undone execute function uc_investor_immutable();
alter table uc_money_received_undone enable row level security;
revoke all on uc_money_received_undone from public,anon,authenticated,service_role;

-- The money record: slip once, match once, or removed by Undo.
create or replace function public.uc_money_received_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare a jsonb:=to_jsonb(new);b jsonb:=to_jsonb(old);slip text[]:=array['slip_path','slip_name','slip_mime','slip_sha256','slip_by','slip_at'];m text[]:=array['state','matched_by','matched_at','match_note'];
begin
 if tg_op='DELETE' and old.state='to_match' and current_setting('autodream.money_undo',true)=txid_current()::text||':'||old.id::text then return old;end if;
 if tg_op='UPDATE' then
  if old.slip_at is null and (a-slip)=(b-slip) then return new;end if;
  if old.state='to_match' and new.state='matched' and (a-m)=(b-m) then return new;end if;
 end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;

-- Bank lines stay fixed, except the line of money removed by Undo.
create function public.uc_bank_movement_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if tg_op='DELETE' and old.source_kind='money_received' and current_setting('autodream.money_undo',true)=txid_current()::text||':'||old.source_id::text then return old;end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;
drop trigger uc_bank_movements_fixed on uc_bank_movements;
create trigger uc_bank_movements_fixed before update or delete on uc_bank_movements for each row execute function uc_bank_movement_guard();

-- Books: the money's entry can only be cancelled (voided) by Undo; nothing else changes.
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
  -- Serialize against fund_car's source-car lock, including when this
  -- transaction started before the funding agreement became visible.
  perform 1 from cars where id=new.car_id for update;
  if exists(select 1 from uc_investor_cars where car_id=new.car_id) then raise exception 'USE_INVESTOR_CAR_BILLS';end if;
 end if;
 return new;
end $$;

alter function uc_money_received_action(text,text,jsonb) rename to uc_money_received_before_undo;
create function public.uc_money_received_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;r uc_money_received;u uc_money_received_undone;c cars;mv uc_bank_movements;loan payments;reason text;jid text;
 loan_snap jsonb;car_reset boolean:=false;old_ctx text;mid uuid;
begin
 if p_action<>'undo' then return uc_money_received_before_undo(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and actor.role='director',false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) k where k not in ('id','reason'))
  or jsonb_typeof(p_data->'reason') is distinct from 'string' then raise exception 'INVALID';end if;
 reason:=trim(p_data->>'reason');
 if length(reason) not between 1 and 300 then raise exception 'REASON_REQUIRED';end if;
 mid:=case when coalesce(p_data->>'id','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (p_data->>'id')::uuid end;
 if mid is null then raise exception 'INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('money-undo:'||mid::text,0));
 select * into r from uc_money_received where id=mid for update;
 if r.id is null then
  -- Pressed twice: the same answer again.
  select * into u from uc_money_received_undone where money_id=mid;
  if u.money_id is null then raise exception 'MONEY_NOT_FOUND';end if;
  return jsonb_build_object('undone',jsonb_build_object('moneyId',u.money_id,'carId',u.car_id,'amountCents',(u.money->>'amount_cents')::bigint,'loanLineRemoved',u.loan_payment is not null,'carReset',u.car_reset));
 end if;
 if r.state<>'to_match' then raise exception 'MONEY_ALREADY_MATCHED';end if;
 if exists(select 1 from uc_money_deduction_sets where money_id=r.id) then raise exception 'MONEY_HAS_DEDUCTIONS';end if;
 if exists(select 1 from uc_payment_claims where money_id=r.id) then raise exception 'MONEY_FROM_CLAIM';end if;
 if exists(select 1 from uc_doc_returns where money_id=r.id) then raise exception 'MONEY_HAS_NOTES';end if;

 perform pg_advisory_xact_lock(hashtextextended('loan-deduction:'||r.car_id,0));
 select * into c from cars where id=r.car_id for update;
 select * into mv from uc_bank_movements where source_kind='money_received' and source_id=r.id;
 jid:='uc:money-received:'||r.id::text;

 perform set_config('autodream.money_undo',txid_current()::text||':'||r.id::text,true);
 -- The entry touches the bank account: the same posting switch it was saved with.
 old_ctx:=current_setting('autodream.uc_posting',true);
 perform set_config('autodream.uc_posting','on',true);
 update journal_entries set voided=true,voided_by=p_actor,voided_at=now(),void_reason=left('Undo: '||reason,300) where id=jid and not coalesce(voided,false);
 perform set_config('autodream.uc_posting',coalesce(old_ctx,''),true);
 if mv.id is not null then delete from uc_bank_movements where id=mv.id;end if;
 delete from uc_money_received where id=r.id;
 perform set_config('autodream.money_undo','',true);

 -- The bank loan line made by the same "Disbursed" press, if nothing else uses it.
 select p.* into loan from payments p
  where p.car_id=c.id and p.type='loan_disbursement' and p.status='pending'
   and p.created_at between r.recorded_at-interval '15 minutes' and r.recorded_at
   and not exists(select 1 from uc_money_deduction_sets s where s.loan_payment_id=p.id)
   and not exists(select 1 from journal_entries j where j.source_id=p.id)
   and uc_company_paid_cents(p.id)=0
  order by p.created_at desc limit 1;
 if loan.id is not null then
  begin delete from payments where id=loan.id;loan_snap:=to_jsonb(loan);
  exception when others then loan_snap:=null;end;
 end if;

 -- The car back to waiting, when nothing else says the money is in.
 if (coalesce(c.money_received,false) or c.disbursement_status='disbursed')
  and (c.disbursement_date is null or left(c.disbursement_date::text,10)=r.received_on::text)
  and not exists(select 1 from uc_money_received where car_id=c.id)
  and not exists(select 1 from uc_company_bank_receipts where car_id=c.id)
  and not exists(select 1 from uc_consignment_dealer_loans where car_id=c.id)
  and not exists(select 1 from journal_entries where car_id=c.id and source_type='disbursement_received' and not coalesce(voided,false)) then
  old_ctx:=current_setting('autodream.consignment_write',true);
  perform set_config('autodream.consignment_write',txid_current()::text||':'||c.id,true);
  update cars set money_received=false,disbursement_status=case when disbursement_status='disbursed' then 'pending' else disbursement_status end,
   disbursement_date=null,disbursement_amount=null where id=c.id;
  perform set_config('autodream.consignment_write',coalesce(old_ctx,''),true);
  car_reset:=true;
 end if;

 insert into uc_money_received_undone(money_id,car_id,money,bank_movement,journal_id,loan_payment,car_before,car_reset,reason,undone_by)
  values(r.id,c.id,to_jsonb(r),case when mv.id is null then null else to_jsonb(mv) end,case when r.before_opening then null else jid end,loan_snap,
   jsonb_build_object('money_received',c.money_received,'disbursement_status',c.disbursement_status,'disbursement_date',c.disbursement_date,'disbursement_amount',c.disbursement_amount),
   car_reset,reason,p_actor);
 return jsonb_build_object('undone',jsonb_build_object('moneyId',r.id,'carId',c.id,'amountCents',r.amount_cents,'loanLineRemoved',loan_snap is not null,'carReset',car_reset));
end $$;

revoke all on function uc_money_received_guard(),uc_bank_movement_guard(),uc_protect_financial_posting(),
 uc_money_received_before_undo(text,text,jsonb),uc_money_received_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_money_received_action(text,text,jsonb) to service_role;
commit;

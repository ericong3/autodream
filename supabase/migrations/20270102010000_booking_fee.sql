-- Booking fee as one story per customer (Director approves every step).
--  * The salesman keys it for the customer, with or without a car. It waits for the Director.
--  * Confirm: money received "to match" (bank movement + books entry), as before. The bank line can be
--    matched at once or later (same answer as Accounting > Tally > Receipts).
--  * The customer changes car: the money follows. The books do not change (it sits in the holding account).
--  * Cancel: Full refund, or the company keeps it. The Director approves. A refund is done only when the
--    bank line going out is matched: books holding account -> bank. Kept: holding account -> income.
--  * While we hold the money the customer cannot go to the bin.
--  * Undo reverses each step: books entry voided, bank line freed, customer's booking fee back.
-- Also brings in 20261205000000 (money before delivery), which never reached the live database.
begin;
do $$ begin
 if to_regprocedure('public.uc_payment_claim_before_tally(text,text,jsonb)') is null or to_regprocedure('public.uc_payment_claim_before_undo(text,text,jsonb)') is null
  or to_regclass('public.uc_tally_mark_lines') is null or to_regclass('public.uc_tally_in') is null or to_regclass('public.uc_tally_held_ties') is null
  or to_regclass('public.uc_money_received_undone') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

-- 1. From 20261205000000, only where missing.
alter table customers add column if not exists booking_fee_claimed boolean;
create or replace function public.uc_payment_claim_salesman(p_car text) returns text language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(nullif(c.assigned_salesperson,''),
  (select cu.assigned_sales_id from customers cu where cu.interested_car_id=c.id and (cu.cash_work_order is not null or cu.loan_work_order is not null) order by cu.id limit 1),
  (select cu.assigned_sales_id from customers cu where cu.interested_car_id=c.id and coalesce(cu.booking_fee,0)>0
    and not coalesce(cu.is_dead,false) and not coalesce(cu.is_trashed,false) order by cu.id limit 1))
 from cars c where c.id=p_car $$;
create or replace function public.uc_payment_claim_open(p_car text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from cars c where c.id=p_car
  and (c.outgoing_consignment is null or c.outgoing_consignment='null'::jsonb)
  and (c.status='delivered'
   or exists(select 1 from customers cu where cu.interested_car_id=c.id and (cu.cash_work_order is not null or cu.loan_work_order is not null))
   or exists(select 1 from customers cu where cu.interested_car_id=c.id and coalesce(cu.booking_fee,0)>0 and not coalesce(cu.is_dead,false) and not coalesce(cu.is_trashed,false)))) $$;
do $$ declare src text;
 old_rule constant text:='if c.status is distinct from ''delivered'' or c.outgoing_consignment is not null and c.outgoing_consignment<>''null''::jsonb then raise exception ''CAR_NOT_DELIVERED'';end if;';
 new_rule constant text:='if not uc_payment_claim_open(c.id) then raise exception ''NO_DEAL_YET'';end if;';
 old_list constant text:='from cars c2 where c2.status=''delivered'' and (c2.outgoing_consignment is null or c2.outgoing_consignment=''null''::jsonb) and uc_payment_claim_salesman(c2.id)=p_actor';
 new_list constant text:='from cars c2 where uc_payment_claim_salesman(c2.id)=p_actor and uc_payment_claim_open(c2.id)';
begin
 src:=pg_get_functiondef('public.uc_payment_claim_before_undo(text,text,jsonb)'::regprocedure);
 if position(new_rule in src)=0 then
  if (length(src)-length(replace(src,old_rule,'')))/length(old_rule)<>2 or position(old_list in src)=0 then raise exception 'PATCH_NOT_APPLIED';end if;
  execute replace(replace(src,old_rule,new_rule),old_list,new_list);
 end if;
 -- The claim also says whose booking it is.
 src:=pg_get_functiondef('public.uc_payment_claim_view(uc_payment_claims)'::regprocedure);
 if position('''moneyId'',k.money_id,' in src)=0 then raise exception 'PATCH_NOT_APPLIED';end if;
 perform set_config('autodream.view_src',src,true);
 -- Money with no car is left out of the per-car totals.
 src:=pg_get_functiondef('public.uc_money_received_before_deductions(text,text,jsonb)'::regprocedure);
 if position('from uc_money_received group by car_id' in src)=0 then raise exception 'PATCH_NOT_APPLIED';end if;
 execute replace(src,'from uc_money_received group by car_id','from uc_money_received where car_id is not null group by car_id');
end $$;

-- 2. A booking belongs to a customer; the car may come later or change.
alter table uc_payment_claims alter column car_id drop not null;
alter table uc_payment_claims add column customer_id text;
alter table uc_payment_claims add constraint uc_payment_claims_whose check(car_id is not null or customer_id is not null);
create index uc_payment_claims_customer on uc_payment_claims(customer_id,submitted_at) where customer_id is not null;
alter table uc_money_received alter column car_id drop not null;
alter table uc_money_received_undone alter column car_id drop not null;
do $$ begin
 execute replace(current_setting('autodream.view_src'),'''moneyId'',k.money_id,','''moneyId'',k.money_id,''customerId'',k.customer_id,''customerName'',(select name from customers where id=k.customer_id),');
end $$;
insert into ledger_accounts(id,name,type) values('acct-booking-kept','Booking fees kept','revenue') on conflict(id) do nothing;

create table public.uc_booking_cancels(
 id uuid primary key default gen_random_uuid(),
 customer_id text not null,
 claim_id uuid references uc_payment_claims(id),       -- none: a booking fee from before this page
 amount_cents bigint not null check(amount_cents between 1 and 100000000000),
 kind text not null check(kind in ('refund','keep')),
 reason text not null check(length(reason) between 1 and 300),
 bank_name text check(length(bank_name) between 1 and 80),account_no text check(length(account_no) between 1 and 60),account_name text check(length(account_name) between 1 and 120),
 state text not null default 'asked' check(state in ('asked','to_pay','done','stopped')),
 asked_by text not null references garage_building_staff(id),asked_at timestamptz not null default now(),
 decided_by text references garage_building_staff(id),decided_at timestamptz,stop_reason text,
 posting_id uuid,line_id text references bank_transactions(id),tally_out_id uuid references uc_tally_out(id),done_on date,saved jsonb,
 check(kind='keep' or (bank_name is not null and account_no is not null and account_name is not null)));
create unique index uc_booking_cancels_open on uc_booking_cancels(customer_id) where state in ('asked','to_pay');
create index uc_booking_cancels_customer on uc_booking_cancels(customer_id,asked_at);
create table public.uc_booking_log(id bigint generated always as identity primary key,customer_id text not null,action text not null,by_staff text not null,at timestamptz not null default now(),data jsonb not null default '{}'::jsonb);
create trigger uc_booking_log_fixed before update or delete on uc_booking_log for each row execute function uc_investor_immutable();
alter table uc_booking_cancels enable row level security;alter table uc_booking_log enable row level security;
revoke all on uc_booking_cancels,uc_booking_log from public,anon,authenticated,service_role;

-- 3. Fixed history, with one more allowed change: the car a booking sits on.
create or replace function public.uc_booking_moving(p_claim uuid) returns boolean language sql stable set search_path=public,pg_temp as $$
 select current_setting('autodream.booking_move',true)=txid_current()::text||':'||p_claim::text $$;
alter function uc_payment_claims_guard() rename to uc_payment_claims_guard_answer;
alter function uc_money_received_guard() rename to uc_money_received_guard_match;
create function public.uc_booking_claim_moves() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin return new;end $$;
drop trigger uc_payment_claims_fixed on uc_payment_claims;
create trigger uc_payment_claims_fixed before update on uc_payment_claims for each row
 when (not (old.customer_id is not null and (to_jsonb(new)-'car_id')=(to_jsonb(old)-'car_id') and coalesce(current_setting('autodream.booking_move',true),'')=txid_current()::text||':'||old.id::text))
 execute function uc_payment_claims_guard_answer();
create trigger uc_payment_claims_kept before delete on uc_payment_claims for each row execute function uc_payment_claims_guard_answer();
drop trigger uc_money_received_fixed on uc_money_received;
create trigger uc_money_received_fixed before update on uc_money_received for each row
 when (not ((to_jsonb(new)-'car_id')=(to_jsonb(old)-'car_id') and coalesce(current_setting('autodream.booking_move_money',true),'')=txid_current()::text||':'||old.id::text))
 execute function uc_money_received_guard_match();
create trigger uc_money_received_kept before delete on uc_money_received for each row execute function uc_money_received_guard_match();
drop function uc_booking_claim_moves();drop function uc_booking_moving(uuid);

create function public.uc_booking_move(p_claim uuid,p_car text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare k uc_payment_claims;
begin
 select * into k from uc_payment_claims where id=p_claim for update;
 if k.customer_id is null or k.car_id is not distinct from p_car then return;end if;
 perform set_config('autodream.booking_move',txid_current()::text||':'||k.id::text,true);
 update uc_payment_claims set car_id=p_car where id=k.id;
 perform set_config('autodream.booking_move','',true);
 if k.money_id is not null then
  perform set_config('autodream.booking_move_money',txid_current()::text||':'||k.money_id::text,true);
  update uc_money_received set car_id=p_car where id=k.money_id;
  perform set_config('autodream.booking_move_money','',true);
 end if;
end $$;

-- 4. Where a customer's booking stands now.
create function public.uc_booking_state(p_customer text) returns jsonb language plpgsql stable security definer set search_path=public,pg_temp as $$
declare c customers;k uc_payment_claims;x uc_booking_cancels;d uc_booking_cancels;sb uc_payment_claims;st text;matched boolean:=false;
begin
 select * into c from customers where id=p_customer;if c.id is null then return null;end if;
 select * into x from uc_booking_cancels where customer_id=c.id and state in ('asked','to_pay');
 select * into k from uc_payment_claims q where q.customer_id=c.id and q.state<>'sent_back' and not exists(select 1 from uc_booking_cancels z where z.claim_id=q.id and z.state='done') order by q.submitted_at desc limit 1;
 if k.id is not null then matched:=exists(select 1 from uc_tally_marks m where m.claim_id=k.id and m.kind='same' and m.undone_at is null);end if;
 if x.id is not null then st:=case when x.state='to_pay' then 'refund_to_pay' when x.kind='keep' then 'keep_asked' else 'refund_asked' end;
 elsif k.id is not null then st:=case when k.state='waiting' then 'checking' when matched then 'in_bank' else 'confirmed' end;
 elsif coalesce(c.booking_fee,0)>0 then st:='old';
 else
  select * into d from uc_booking_cancels where customer_id=c.id and state='done' order by decided_at desc limit 1;
  select * into sb from uc_payment_claims where customer_id=c.id and state='sent_back' order by reviewed_at desc limit 1;
  if sb.id is not null and (d.id is null or sb.reviewed_at>d.decided_at) then st:='sent_back';k:=sb;d:=null;
  elsif d.id is not null then st:=case d.kind when 'keep' then 'kept' else 'refunded' end;x:=d;select * into k from uc_payment_claims where id=d.claim_id;
  else return null;end if;
 end if;
 return jsonb_build_object('customerId',c.id,'state',st,
  'held',st not in ('sent_back','kept','refunded') and not coalesce(c.delivered,false) and not (st='old' and coalesce(c.is_trashed,false)),
  'amountCents',coalesce(x.amount_cents,k.amount_cents,round(c.booking_fee::numeric*100)::bigint),'claimId',k.id,'paidOn',k.paid_on,'method',k.method,'sentBack',case when st='sent_back' then k.reason end,
  'rejected',case when st in ('confirmed','in_bank','old') then (select z.stop_reason from uc_booking_cancels z where z.customer_id=c.id order by z.asked_at desc limit 1) end,'cancelId',x.id,'kind',x.kind,'reason',x.reason,'bankName',x.bank_name,'accountNo',x.account_no,'accountName',x.account_name);
end $$;

-- 5. The customer row: no bin while we hold the money; the booking fee only changes here; the money follows the car.
create function public.uc_booking_customer_guard() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare s jsonb;cid uuid;
begin
 if tg_op='DELETE' then
  if coalesce((uc_booking_state(old.id)->>'held')::boolean,false) then raise exception 'BOOKING_HELD';end if;
  return old;
 end if;
 if not (coalesce(new.is_trashed,false) and not coalesce(old.is_trashed,false) or new.interested_car_id is distinct from old.interested_car_id
   or new.booking_fee is distinct from old.booking_fee or coalesce(new.delivered,false) and not coalesce(old.delivered,false)) then return new;end if;
 s:=uc_booking_state(old.id);
 if s is null then return new;end if;
 if coalesce(new.is_trashed,false) and not coalesce(old.is_trashed,false) and (s->>'held')::boolean then raise exception 'BOOKING_HELD';end if;
 if coalesce(new.delivered,false) and not coalesce(old.delivered,false) and s->>'state' in ('refund_asked','keep_asked','refund_to_pay') then raise exception 'BOOKING_CANCEL_OPEN';end if;
 if new.booking_fee is distinct from old.booking_fee and coalesce(current_setting('autodream.booking_write',true),'')<>txid_current()::text
  and s->>'state' not in ('old','sent_back','kept','refunded') then raise exception 'BOOKING_FIXED';end if;
 if new.interested_car_id is distinct from old.interested_car_id and not coalesce(old.delivered,false) and s->>'state' not in ('sent_back','kept','refunded','old') then
  cid:=(s->>'claimId')::uuid;
  if cid is not null and not exists(select 1 from uc_money_received m join uc_payment_claims q on q.money_id=m.id where q.id=cid and m.state='matched') then
   perform uc_booking_move(cid,nullif(new.interested_car_id,''));
  end if;
 end if;
 return new;
end $$;
create trigger uc_booking_customer before update or delete on customers for each row execute function uc_booking_customer_guard();

-- Sent back: the customer has no booking fee any more (from here or from Tally).
create function public.uc_booking_claim_back() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
 perform set_config('autodream.booking_write',txid_current()::text,true);
 update customers set booking_fee=null,booking_fee_claimed=null,booking_fee_locked=null,booking_fee_recorded_at=null,booking_fee_receipt_url=null,booking_fee_deposit_receipt_url=null where id=new.customer_id;
 perform set_config('autodream.booking_write','',true);
 return null;
end $$;
create trigger uc_booking_claim_back after update on uc_payment_claims for each row when (new.customer_id is not null and old.state<>'sent_back' and new.state='sent_back') execute function uc_booking_claim_back();

-- 6. The old doors: bookings are answered on their own page.
alter function uc_payment_claim_action(text,text,jsonb) rename to uc_payment_claim_before_booking;
create function public.uc_payment_claim_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare res jsonb;k uc_payment_claims;
begin
 if p_action in ('confirm','send_back','undo','tally_reject') and jsonb_typeof(p_data)='object' then
  select * into k from uc_payment_claims where id::text=lower(coalesce(p_data->>'id',p_data->>'claimId'));
  if k.customer_id is not null and p_action<>'tally_reject' then raise exception 'BOOKING_OWN_PAGE';end if;
  if k.customer_id is not null and exists(select 1 from uc_booking_cancels where claim_id=k.id and state<>'stopped') then raise exception 'BOOKING_CANCEL_OPEN';end if;
 end if;
 res:=uc_payment_claim_before_booking(p_actor,p_action,p_data);
 if p_action='waiting' then
  res:=jsonb_set(res,'{claims}',coalesce((select jsonb_agg(e order by n) from jsonb_array_elements(res->'claims') with ordinality t(e,n) where e->>'customerId' is null),'[]'::jsonb));
 end if;
 return res;
end $$;
alter function public.uc_tally_out_action(text,text,jsonb) rename to uc_tally_out_action_booking;
create function public.uc_tally_out_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_action='out_undo' and jsonb_typeof(p_data)='object' and coalesce(current_setting('autodream.booking_write',true),'')<>txid_current()::text
  and exists(select 1 from uc_booking_cancels where tally_out_id::text=lower(p_data->>'id') and state='done') then raise exception 'BOOKING_OWN_PAGE';end if;
 return uc_tally_out_action_booking(p_actor,p_action,p_data);
end $$;

-- 7. Bank lines that could be this money, still free.
create function public.uc_booking_lines(p_direction text,p_cents bigint,p_from date,p_to date) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'on',l.txn_date,'text',left(l.description,80))),'[]'::jsonb) from (
  select b.id,b.txn_date,b.description from bank_transactions b
  where b.direction=p_direction and round(abs(b.amount)*100)::bigint=p_cents and b.txn_date between p_from and p_to
   and case when p_direction='credit' then not exists(select 1 from uc_tally_mark_lines t join uc_tally_marks m on m.id=t.mark_id where t.line_id=b.id and m.undone_at is null and m.kind='same')
     and not exists(select 1 from uc_tally_in i where i.line_id=b.id and i.undone_at is null)
    else not exists(select 1 from uc_tally_out o where o.line_id=b.id and o.undone_at is null) end
  order by b.txn_date,b.id limit 8) l $$;

create function public.uc_booking_match(p_actor text,p_claim uuid,p_line text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare m uuid;
begin
 if coalesce(p_line,'')='' then raise exception 'LINE_NOT_MONEY_IN';end if;
 perform pg_advisory_xact_lock(hashtextextended('tally-line:'||p_line,0));
 if exists(select 1 from uc_tally_in where line_id=p_line and undone_at is null) then raise exception 'LINE_TOO_SMALL';end if;
 select id into m from uc_tally_marks where claim_id=p_claim and kind='wait' and undone_at is null;
 if m is not null then perform uc_payment_claim_before_booking(p_actor,'tally_undo',jsonb_build_object('id',m));end if;
 perform uc_payment_claim_before_booking(p_actor,'tally_mark',jsonb_build_object('claimId',p_claim,'kind','same','lineId',p_line));
end $$;

-- 8. Close a booking (refunded / kept), and open it again.
create function public.uc_booking_close(p_actor text,p_cancel uuid,p_line text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare x uc_booking_cancels;c customers;k uc_payment_claims;m uc_money_received;b uc_investor_banks;ln bank_transactions;pid uuid:=gen_random_uuid();d date:=(now() at time zone 'Asia/Kuala_Lumpur')::date;ans jsonb;bank_acct text;n int;
begin
 select * into x from uc_booking_cancels where id=p_cancel for update;
 select * into c from customers where id=x.customer_id for update;
 if coalesce(c.delivered,false) then raise exception 'BOOKING_DELIVERED';end if;
 if c.cash_work_order is not null or c.loan_work_order is not null then raise exception 'DEAL_FIRST';end if;
 if x.claim_id is not null then
  select * into k from uc_payment_claims where id=x.claim_id;
  if k.state<>'confirmed' then raise exception 'NOT_CONFIRMED';end if;
  select * into m from uc_money_received where id=k.money_id for update;
  if m.state<>'to_match' then raise exception 'MONEY_ALREADY_MATCHED';end if;
 end if;
 if x.kind='refund' then
  select * into ln from bank_transactions where id=p_line;
  if ln.id is null or ln.direction<>'debit' or round(abs(ln.amount)*100)::bigint<>x.amount_cents then raise exception 'LINE_NOT_MONEY_OUT';end if;
  ans:=uc_tally_out_action_booking(p_actor,'out_mark',jsonb_build_object('lineId',ln.id,'kind','general','group','Customer refund','note',left('Booking refund '||c.name,300)));
  d:=ln.txn_date;
  if m.id is not null then select * into b from uc_investor_banks where id=m.bank_id;
  else select count(*) into n from uc_investor_banks;if n=1 then select * into b from uc_investor_banks limit 1;end if;end if;
  -- An old booking fee was never in the books here, so only the bank line is answered.
  if m.id is not null and d>=b.opening_date then
   bank_acct:='acct-bank-uc-'||md5('bank:'||b.id::text);
   insert into uc_bank_movements(bank_id,amount_cents,paid_on,bank_reference,source_kind,source_id,recorded_by) values(b.id,-x.amount_cents,d,'BR-'||left(md5(pid::text),12),'money_received',pid,p_actor);
   perform uc_post_journal('money-received:'||pid,d,'Booking fee refunded - '||c.name,null,p_actor,jsonb_build_array(
    jsonb_build_object('accountId',case when m.before_opening then 'acct-opening-review' else 'acct-money-to-match' end,'debit',x.amount_cents::numeric/100,'credit',0),jsonb_build_object('accountId',bank_acct,'debit',0,'credit',x.amount_cents::numeric/100)));
  end if;
 elsif m.id is not null and not m.before_opening then
  perform uc_post_journal('money-received:'||pid,d,'Booking fee kept - '||c.name,null,p_actor,jsonb_build_array(
   jsonb_build_object('accountId','acct-money-to-match','debit',x.amount_cents::numeric/100,'credit',0),jsonb_build_object('accountId','acct-booking-kept','debit',0,'credit',x.amount_cents::numeric/100)));
 end if;
 update uc_booking_cancels set state='done',posting_id=pid,line_id=ln.id,tally_out_id=(ans->'answer'->>'id')::uuid,done_on=d,decided_by=p_actor,decided_at=now(),
  saved=jsonb_build_object('fee',c.booking_fee,'claimed',c.booking_fee_claimed,'locked',c.booking_fee_locked,'recorded',c.booking_fee_recorded_at,'receipt',c.booking_fee_receipt_url,'deposit',c.booking_fee_deposit_receipt_url) where id=x.id;
 if k.id is not null then perform uc_booking_move(k.id,null);end if;
 perform set_config('autodream.booking_write',txid_current()::text,true);
 update customers set booking_fee=null,booking_fee_claimed=null,booking_fee_locked=null,booking_fee_recorded_at=null,booking_fee_receipt_url=null,booking_fee_deposit_receipt_url=null where id=c.id;
 perform set_config('autodream.booking_write','',true);
end $$;

create function public.uc_booking_reopen(p_actor text,p_cancel uuid,p_reason text) returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare x uc_booking_cancels;c customers;old_flag text;
begin
 select * into x from uc_booking_cancels where id=p_cancel for update;
 select * into c from customers where id=x.customer_id for update;
 if c.id is null or coalesce(c.is_trashed,false) then raise exception 'CUSTOMER_IN_BIN';end if;
 perform set_config('autodream.money_undo',txid_current()::text||':'||x.posting_id::text,true);
 old_flag:=current_setting('autodream.uc_posting',true);perform set_config('autodream.uc_posting','on',true);
 update journal_entries set voided=true,voided_by=p_actor,voided_at=now(),void_reason=left('Undo: '||p_reason,300) where id='uc:money-received:'||x.posting_id::text and not coalesce(voided,false);
 perform set_config('autodream.uc_posting',coalesce(old_flag,''),true);
 delete from uc_bank_movements where source_kind='money_received' and source_id=x.posting_id;
 perform set_config('autodream.money_undo','',true);
 perform set_config('autodream.booking_write',txid_current()::text,true);
 if x.tally_out_id is not null then perform uc_tally_out_action(p_actor,'out_undo',jsonb_build_object('id',x.tally_out_id));end if;
 update uc_booking_cancels set state=case kind when 'refund' then 'to_pay' else 'asked' end,posting_id=null,line_id=null,tally_out_id=null,done_on=null,saved=null where id=x.id;
 update customers set booking_fee=(x.saved->>'fee')::numeric,booking_fee_claimed=(x.saved->>'claimed')::boolean,booking_fee_locked=(x.saved->>'locked')::boolean,
  booking_fee_recorded_at=(jsonb_populate_record(null::customers,jsonb_build_object('booking_fee_recorded_at',x.saved->'recorded'))).booking_fee_recorded_at,
  booking_fee_receipt_url=x.saved->>'receipt',booking_fee_deposit_receipt_url=x.saved->>'deposit' where id=c.id;
 perform set_config('autodream.booking_write','',true);
 if x.claim_id is not null then perform uc_booking_move(x.claim_id,nullif(c.interested_car_id,''));end if;
end $$;

-- 9. Every booking action.
create function public.uc_booking_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare a garage_building_staff;c customers;s jsonb;k uc_payment_claims;m uc_money_received;b uc_investor_banks;x uc_booking_cancels;req text;amount bigint;day date;path text;fp text;sha text;mime text;fname text;ok boolean;why text;n int;mk uuid;today date:=(now() at time zone 'Asia/Kuala_Lumpur')::date;
begin
 select * into a from garage_building_staff where id=p_actor;
 if a.id is null or not coalesce(a.enabled and a.registration_status='active' and a.business_access in ('used_car','both') and (a.role='director'
   or a.role='admin' and p_action in ('list','waiting','submit_check','submit','ask','unask','slip_read') or a.role='salesperson' and p_action in ('list','submit_check','submit','ask','unask','slip_read')),false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'INVALID';end if;

 if p_action='list' then
  return jsonb_build_object('bookings',coalesce((select jsonb_agg(q.s) from (select uc_booking_state(cu.id) s from customers cu
   where (coalesce(cu.booking_fee,0)>0 and not coalesce(cu.delivered,false) or exists(select 1 from uc_payment_claims z where z.customer_id=cu.id) or exists(select 1 from uc_booking_cancels z where z.customer_id=cu.id))
    and (a.role<>'salesperson' or cu.assigned_sales_id=a.id)) q where q.s is not null),'[]'::jsonb));
 end if;
 if p_action='waiting' then
  return jsonb_build_object('banks',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name) order by name),'[]'::jsonb) from uc_investor_banks),
   'items',coalesce((select jsonb_agg(q.s||jsonb_build_object('customerName',q.name,'salesman',q.sales,'car',q.car,
     'lines',case when q.s->>'state' in ('checking','confirmed') then uc_booking_lines('credit',(q.s->>'amountCents')::bigint,(q.s->>'paidOn')::date-1,(q.s->>'paidOn')::date+10)
      when q.s->>'state'='refund_to_pay' then uc_booking_lines('debit',(q.s->>'amountCents')::bigint,q.asked-3,today) else '[]'::jsonb end) order by q.at)
    from (select uc_booking_state(cu.id) s,cu.name,(select name from garage_building_staff where id=cu.assigned_sales_id) sales,
      (select concat_ws(' ',ca.make,ca.model,ca.car_plate) from cars ca where ca.id=cu.interested_car_id) car,z.asked,z.at
     from customers cu join (select customer_id,max(at) at,max(asked) asked from (
       select customer_id,submitted_at at,null::date asked from uc_payment_claims where customer_id is not null and state<>'sent_back'
       union all select customer_id,asked_at,(asked_at at time zone 'Asia/Kuala_Lumpur')::date from uc_booking_cancels where state in ('asked','to_pay')) u group by customer_id) z on z.customer_id=cu.id) q
    where q.s->>'state' in ('checking','confirmed','refund_asked','keep_asked','refund_to_pay')),'[]'::jsonb));
 end if;

 select * into c from customers where id=p_data->>'customerId';
 if c.id is null then raise exception 'CUSTOMER_NOT_FOUND';end if;
 if a.role='salesperson' and c.assigned_sales_id is distinct from a.id then raise exception 'NOT_ALLOWED';end if;
 perform pg_advisory_xact_lock(hashtextextended('booking:'||c.id,0));
 select * into c from customers where id=c.id;
 if p_action='submit' then
  req:=p_data->>'requestId';if coalesce(req,'')!~'^[A-Za-z0-9_-]{16,80}$' then raise exception 'INVALID';end if;
  select * into k from uc_payment_claims where submitted_by=p_actor and request_id=req;
  if found then if k.payload is distinct from p_data then raise exception 'REQUEST_CHANGED';end if;return jsonb_build_object('booking',uc_booking_state(c.id));end if;
 end if;
 s:=uc_booking_state(c.id);
 if p_action='slip_read' then
  select * into k from uc_payment_claims where id=(s->>'claimId')::uuid;
  if k.id is null then raise exception 'NO_SLIP';end if;
  return jsonb_build_object('path',k.slip_path,'fileName',k.slip_name);
 end if;
 if p_action in ('submit_check','submit') then
  if coalesce(c.is_trashed,false) or coalesce(c.is_dead,false) or coalesce(c.delivered,false) then raise exception 'CUSTOMER_NOT_ACTIVE';end if;
  if s is not null and s->>'state' not in ('old','sent_back','kept','refunded') then raise exception 'BOOKING_EXISTS';end if;
  if p_action='submit_check' then return jsonb_build_object('ok',true);end if;
  if jsonb_typeof(p_data->'amountCents') is distinct from 'number' or coalesce(p_data->>'amountCents','')!~'^[1-9][0-9]{0,8}$' or coalesce(p_data->>'method','') not in ('transfer','card','cash') then raise exception 'INVALID';end if;
  amount:=(p_data->>'amountCents')::bigint;
  day:=case when coalesce(p_data->>'paidOn','')~'^\d{4}-\d{2}-\d{2}$' then (p_data->>'paidOn')::date end;
  if day is null or day<date '2000-01-01' or day>today then raise exception 'INVALID_DATE';end if;
  path:=coalesce(p_data->>'path','');fp:=split_part(path,'/',3);
  if split_part(path,'/',1)<>'payment-claims' or split_part(path,'/',2)<>c.id or fp!~'^[0-9a-f]{64}\.(png|jpg|pdf)$' or split_part(path,'/',4)<>'' then raise exception 'INVALID';end if;
  sha:=left(fp,64);mime:=case when fp like '%.pdf' then 'application/pdf' when fp like '%.jpg' then 'image/jpeg' else 'image/png' end;fname:=trim(coalesce(p_data->>'fileName',''));
  if p_data->>'mimeType' is distinct from mime or length(fname) not between 1 and 120 or fname~'[[:cntrl:]/\\]' then raise exception 'INVALID';end if;
  if to_regclass('storage.objects') is not null then
   execute 'select exists(select 1 from storage.objects where bucket_id=$1 and name=$2)' into ok using 'finance-evidence',path;
   if not ok then raise exception 'UPLOAD_MISSING';end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('booking-slip:'||sha,0));
  if exists(select 1 from uc_payment_claims where slip_sha256=sha and state<>'sent_back') then raise exception 'DUPLICATE_SLIP';end if;
  insert into uc_payment_claims(car_id,customer_id,piece,amount_cents,paid_on,method,note,slip_path,slip_name,slip_mime,slip_sha256,submitted_by,request_id,payload)
   values(nullif(c.interested_car_id,''),c.id,'deposit',amount,day,p_data->>'method','Booking fee',path,fname,mime,sha,p_actor,req,p_data);
  perform set_config('autodream.booking_write',txid_current()::text,true);
  update customers set booking_fee=amount::numeric/100,booking_fee_claimed=true,booking_fee_locked=true,booking_fee_recorded_at=now(),booking_fee_receipt_url=null,booking_fee_deposit_receipt_url=null,last_action_at=now() where id=c.id;
  perform set_config('autodream.booking_write','',true);

 elsif p_action='ask' then
  if s is null or s->>'state' not in ('confirmed','in_bank','old') then raise exception 'BOOKING_NOT_READY';end if;
  if coalesce(c.delivered,false) then raise exception 'BOOKING_DELIVERED';end if;
  if c.cash_work_order is not null or c.loan_work_order is not null then raise exception 'DEAL_FIRST';end if;
  why:=trim(coalesce(p_data->>'reason',''));
  if length(why) not between 1 and 300 then raise exception 'REASON_REQUIRED';end if;
  if coalesce(p_data->>'kind','') not in ('refund','keep') then raise exception 'INVALID';end if;
  insert into uc_booking_cancels(customer_id,claim_id,amount_cents,kind,reason,bank_name,account_no,account_name,asked_by)
   values(c.id,(s->>'claimId')::uuid,(s->>'amountCents')::bigint,p_data->>'kind',why,
    case when p_data->>'kind'='refund' then trim(p_data->>'bankName') end,case when p_data->>'kind'='refund' then trim(p_data->>'accountNo') end,case when p_data->>'kind'='refund' then trim(p_data->>'accountName') end,p_actor);

 elsif p_action in ('unask','reject') then
  if s->>'state' is null or s->>'state' not in ('refund_asked','keep_asked') then raise exception 'NOT_WAITING';end if;
  why:=trim(coalesce(p_data->>'reason',''));
  if p_action='reject' and length(why) not between 1 and 300 then raise exception 'REASON_REQUIRED';end if;
  update uc_booking_cancels set state='stopped',decided_by=p_actor,decided_at=now(),stop_reason=nullif(why,'') where id=(s->>'cancelId')::uuid;

 elsif p_action='confirm' then
  if s->>'state' is distinct from 'checking' then raise exception 'NOT_WAITING';end if;
  select * into k from uc_payment_claims where id=(s->>'claimId')::uuid for update;
  if nullif(p_data->>'bankAccountId','') is not null then select * into b from uc_investor_banks where id::text=lower(p_data->>'bankAccountId');
  else select count(*) into n from uc_investor_banks;if n=1 then select * into b from uc_investor_banks limit 1;end if;end if;
  if b.id is null then raise exception 'BANK_REQUIRED';end if;
  day:=coalesce((select txn_date from bank_transactions where id=p_data->>'lineId'),k.paid_on);
  insert into uc_money_received(car_id,amount_cents,received_on,bank_id,bank_reference,before_opening,note,recorded_by,request_id,payload,slip_path,slip_name,slip_mime,slip_sha256,slip_by,slip_at)
   values(k.car_id,k.amount_cents,day,b.id,'BK-'||left(md5(gen_random_uuid()::text),12),day<b.opening_date,left('Booking fee - '||c.name,500),p_actor,'claim_'||replace(k.id::text,'-',''),
    jsonb_build_object('booking',k.id),k.slip_path,k.slip_name,k.slip_mime,k.slip_sha256,k.submitted_by,now()) returning * into m;
  if not m.before_opening then
   insert into uc_bank_movements(bank_id,amount_cents,paid_on,bank_reference,source_kind,source_id,recorded_by) values(b.id,m.amount_cents,day,m.bank_reference,'money_received',m.id,p_actor);
   perform uc_post_journal('money-received:'||m.id,day,'Booking fee received - '||c.name,null,p_actor,jsonb_build_array(
    jsonb_build_object('accountId','acct-bank-uc-'||md5('bank:'||b.id::text),'debit',m.amount_cents::numeric/100,'credit',0),jsonb_build_object('accountId','acct-money-to-match','debit',0,'credit',m.amount_cents::numeric/100)));
  end if;
  update uc_payment_claims set state='confirmed',reviewed_by=p_actor,reviewed_at=now(),money_id=m.id where id=k.id;
  if nullif(p_data->>'lineId','') is not null then perform uc_booking_match(p_actor,k.id,p_data->>'lineId');end if;

 elsif p_action='match' then
  if s->>'state' is distinct from 'confirmed' then raise exception 'NOT_WAITING';end if;
  perform uc_booking_match(p_actor,(s->>'claimId')::uuid,p_data->>'lineId');

 elsif p_action='send_back' then
  if s->>'state' is distinct from 'checking' then raise exception 'NOT_WAITING';end if;
  perform uc_payment_claim_before_booking(p_actor,'send_back',jsonb_build_object('id',s->>'claimId','reason',coalesce(p_data->>'reason','')));

 elsif p_action='approve' then
  if s->>'state' is distinct from p_data->>'state' or s->>'state' not in ('refund_asked','keep_asked') then raise exception 'NOT_WAITING';end if;
  if s->>'state'='keep_asked' then perform uc_booking_close(p_actor,(s->>'cancelId')::uuid,null);
  else
   if c.cash_work_order is not null or c.loan_work_order is not null then raise exception 'DEAL_FIRST';end if;
   update uc_booking_cancels set state='to_pay',decided_by=p_actor,decided_at=now() where id=(s->>'cancelId')::uuid;end if;

 elsif p_action='paid' then
  if s->>'state' is distinct from 'refund_to_pay' then raise exception 'NOT_WAITING';end if;
  perform uc_booking_close(p_actor,(s->>'cancelId')::uuid,p_data->>'lineId');

 elsif p_action='undo' then
  why:=trim(coalesce(p_data->>'reason',''));
  if length(why) not between 1 and 300 then raise exception 'REASON_REQUIRED';end if;
  if s->>'state' is distinct from p_data->>'state' then raise exception 'NOT_WAITING';end if;
  if s->>'state' in ('refunded','kept') then perform uc_booking_reopen(p_actor,(s->>'cancelId')::uuid,why);
  elsif s->>'state'='refund_to_pay' then update uc_booking_cancels set state='asked',decided_by=null,decided_at=null where id=(s->>'cancelId')::uuid;
  elsif s->>'state' in ('confirmed','in_bank') then
   if coalesce(c.delivered,false) then raise exception 'BOOKING_DELIVERED';end if;
   for mk in select id from uc_tally_marks where claim_id=(s->>'claimId')::uuid and undone_at is null and kind<>'reject' loop
    perform uc_payment_claim_before_booking(p_actor,'tally_undo',jsonb_build_object('id',mk));end loop;
   perform uc_payment_claim_before_booking(p_actor,'undo',jsonb_build_object('id',s->>'claimId','reason',why));
  else raise exception 'NOT_WAITING';end if;
 else raise exception 'INVALID';end if;

 insert into uc_booking_log(customer_id,action,by_staff,data) values(c.id,p_action,p_actor,jsonb_build_object('before',s,'lineId',p_data->'lineId','reason',p_data->'reason'));
 return jsonb_build_object('booking',uc_booking_state(c.id));
end $$;

do $$ declare f record;begin
 for f in select p.oid::regprocedure sig from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.proname like 'uc\_booking\_%' or p.proname in ('uc_payment_claim_before_booking','uc_payment_claim_action','uc_payment_claim_salesman','uc_payment_claim_open','uc_tally_out_action_booking','uc_tally_out_action')) loop
  execute format('revoke all on function %s from public,anon,authenticated,service_role',f.sig);
 end loop;
end $$;
grant execute on function uc_booking_action(text,text,jsonb),uc_payment_claim_action(text,text,jsonb),uc_tally_out_action(text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;

-- Check: should say true.
select to_regprocedure('public.uc_booking_action(text,text,jsonb)') is not null
 and exists(select 1 from pg_trigger where tgname='uc_booking_customer' and not tgisinternal)
 and exists(select 1 from information_schema.columns where table_name='customers' and column_name='booking_fee_claimed')
 and not has_function_privilege('anon','public.uc_booking_action(text,text,jsonb)','execute') as ok;

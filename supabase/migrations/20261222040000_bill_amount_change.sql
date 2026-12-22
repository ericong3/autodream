-- Change a car bill's amount (Director): repair or car cost bill on a company car, still to pay.
-- No new invoice needed; a reason is. One step changes the bill, the car cost and the books
-- (cost account / pay owed for the difference, dated today). If what the bank already paid
-- now covers the bill, it becomes paid (Tally Undo still puts it back). Every change is logged.
begin;
create table public.uc_bill_amount_changes(
 id uuid primary key default gen_random_uuid(),
 payment_id text not null references payments(id),
 car_id text not null references cars(id),
 before_cents bigint not null check (before_cents>=0),
 after_cents bigint not null check (after_cents>=0),
 reason text not null check (length(reason) between 3 and 300),
 journal_id text not null unique,
 made_paid boolean not null default false,
 changed_by text not null references garage_building_staff(id),
 changed_at timestamptz not null default now()
);
create index uc_bill_amount_changes_car on public.uc_bill_amount_changes(car_id);
alter table public.uc_bill_amount_changes enable row level security;
revoke all on public.uc_bill_amount_changes from public,anon,authenticated,service_role;
create trigger uc_bill_amount_changes_fixed before update or delete on public.uc_bill_amount_changes for each row execute function uc_investor_immutable();
create trigger uc_bill_amount_changes_no_truncate before truncate on public.uc_bill_amount_changes execute function uc_investor_immutable();

-- A paid-from-bank bill keeps its amount fixed. Allow exactly this one change: the amount only,
-- inside this function (wraps the live rule, does not replace it).
alter function public.uc_consignment_replacement_allowed(jsonb,jsonb) rename to uc_replacement_before_bill_amount;
create function public.uc_consignment_replacement_allowed(p_before jsonb,p_after jsonb) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select uc_replacement_before_bill_amount(p_before,p_after)
  or (current_setting('autodream.bill_amount',true)=txid_current()::text||':'||(p_before->>'id') and (p_before-'amount')=(p_after-'amount'))
$$;
revoke all on function public.uc_replacement_before_bill_amount(jsonb,jsonb),public.uc_consignment_replacement_allowed(jsonb,jsonb) from public,anon,authenticated,service_role;

create function public.uc_bill_amount_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;pay payments;c cars;before_c bigint;after_c bigint;paid bigint;diff bigint;why text;jid text;acct text;mid text;rid text;
 last_pay uc_tally_out_pays;made boolean:=false;ch uc_bill_amount_changes;
begin
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.role='director' and actor.business_access in ('used_car','both'),false) then raise exception 'NOT_ALLOWED';end if;
 if p_action='bill_changes' then
  if coalesce(p_data->>'carId','')!~'^[A-Za-z0-9_-]{1,100}$' then raise exception 'INVALID';end if;
  return jsonb_build_object('changes',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'paymentId',x.payment_id,'beforeCents',x.before_cents,'afterCents',x.after_cents,'reason',x.reason,
   'madePaid',x.made_paid,'by',(select name from garage_building_staff where id=x.changed_by),'at',x.changed_at) order by x.changed_at desc) from uc_bill_amount_changes x where x.car_id=p_data->>'carId'),'[]'::jsonb));
 end if;
 if p_action<>'bill_amount' then raise exception 'INVALID';end if;
 if coalesce(p_data->>'paymentId','')!~'^[A-Za-z0-9_:-]{1,180}$' or jsonb_typeof(p_data->'amountCents') is distinct from 'number' or coalesce(p_data->>'amountCents','')!~'^\d{1,12}$' then raise exception 'INVALID';end if;
 why:=trim(coalesce(p_data->>'reason',''));if length(why) not between 3 and 300 or why~'[[:cntrl:]]' then raise exception 'REASON_REQUIRED';end if;
 select * into pay from payments where id=p_data->>'paymentId' for update;
 if pay.id is null then raise exception 'BILL_NOT_FOUND';end if;
 select * into c from cars where id=pay.car_id for update;
 if c.id is null or pay.type not in ('repair','misc_cost') then raise exception 'BILL_TYPE_NOT_ALLOWED';end if;
 if exists(select 1 from uc_investor_cars where car_id=c.id) or c.investor_id is not null or coalesce(to_jsonb(c)->>'investor_tagged','false')='true'
  or c.consignment is not null and c.consignment<>'null'::jsonb or exists(select 1 from uc_consignment_cases where car_id=c.id) then raise exception 'BILL_OWN_PAGE';end if;
 if pay.status<>'pending' then raise exception 'BILL_ALREADY_PAID';end if;
 if coalesce((to_jsonb(pay)->>'obligation_replaced')::boolean,false) or exists(select 1 from uc_company_bill_adjustments where root_payment_id=pay.id) then raise exception 'BILL_OWN_PAGE';end if;
 before_c:=uc_commission_cents(to_jsonb(pay)->'amount');after_c:=(p_data->>'amountCents')::bigint;
 if after_c=before_c then raise exception 'NO_CHANGE';end if;
 paid:=uc_company_paid_cents(pay.id);
 if after_c<paid then raise exception 'LESS_THAN_PAID';end if;
 diff:=after_c-before_c;
 acct:=case when c.status in ('delivered','sold') then 'acct-cogs-own' else 'acct-inv-own' end;
 jid:='bill-amount:'||gen_random_uuid()::text;
 -- The bill and its source (repair job or car cost line).
 perform set_config('autodream.company_bank_payment',txid_current()::text||':'||pay.id,true);
 perform set_config('autodream.bill_amount',txid_current()::text||':'||pay.id,true);
 update payments set amount=round(after_c::numeric/100,2) where id=pay.id;
 perform set_config('autodream.bill_amount','',true);
 rid:=nullif(to_jsonb(pay)->>'repair_job_id','');mid:=nullif(to_jsonb(pay)->>'misc_cost_id','');
 if pay.type='repair' and rid is not null then update repairs set actual_cost=round(after_c::numeric/100,2) where id=rid and car_id=c.id;end if;
 if pay.type='misc_cost' and mid is not null then
  update cars set misc_costs=(select jsonb_agg(case when e->>'id'=mid then jsonb_set(e,'{amount}',to_jsonb(round(after_c::numeric/100,2))) else e end order by o)
   from jsonb_array_elements(coalesce(nullif(misc_costs,'null'::jsonb),'[]'::jsonb)) with ordinality q(e,o)) where id=c.id;
 end if;
 -- Books: the difference between the car cost and pay owed, dated today.
 insert into journal_entries(id,date,description,lines,source_type,source_id,car_id,created_by)
  values(jid,(now() at time zone 'Asia/Kuala_Lumpur')::date,'Bill amount '||to_char(before_c::numeric/100,'FM999,999,990.00')||' → '||to_char(after_c::numeric/100,'FM999,999,990.00')||': '||why,
   case when diff>0 then jsonb_build_array(jsonb_build_object('accountId',acct,'debit',diff::numeric/100,'credit',0),jsonb_build_object('accountId','acct-ap','debit',0,'credit',diff::numeric/100))
   else jsonb_build_array(jsonb_build_object('accountId','acct-ap','debit',(-diff)::numeric/100,'credit',0),jsonb_build_object('accountId',acct,'debit',0,'credit',(-diff)::numeric/100)) end,
   'bill_amount_change',pay.id,c.id,p_actor);
 -- Paid now? Mark it paid on the last bank date (a Tally Undo still puts it back, see below).
 if paid>0 and paid>=after_c then
  select x.* into last_pay from uc_tally_out_pays x where x.payment_id=pay.id and x.undone_at is null order by x.paid_on desc,x.created_at desc limit 1;
  if last_pay.id is not null then
   perform set_config('autodream.tally_pay',txid_current()::text||':'||pay.id,true);
   update payments set status='transferred',transferred_at=(last_pay.paid_on::text||'T12:00:00+08:00')::timestamptz,transferred_by=p_actor where id=pay.id;
   perform set_config('autodream.tally_pay','',true);
   made:=true;
  end if;
 end if;
 perform set_config('autodream.company_bank_payment','',true);
 insert into uc_bill_amount_changes(payment_id,car_id,before_cents,after_cents,reason,journal_id,made_paid,changed_by)
  values(pay.id,c.id,before_c,after_c,why,jid,made,p_actor) returning * into ch;
 return jsonb_build_object('change',to_jsonb(ch),
  'payment',(select to_jsonb(p)||jsonb_build_object('bank_paid_cents',uc_company_paid_cents(p.id)) from payments p where id=pay.id),
  'car',(select to_jsonb(x) from cars x where id=c.id),
  'repairs',coalesce((select jsonb_agg(to_jsonb(r)) from repairs r where car_id=c.id),'[]'::jsonb),
  'journal',(select to_jsonb(j) from journal_entries j where id=jid));
end $$;
revoke all on function public.uc_bill_amount_action(text,text,jsonb) from public,anon,authenticated;

-- Tally Undo: a bill made paid by an amount change goes back to "to pay" too (patch the live Undo).
do $p$ declare body text;old text:='if r.set_status and pay.status=''transferred'' then';begin
 select pg_get_functiondef('public.uc_tally_out_unpay(uuid,text)'::regprocedure) into body;
 if position(old in body)=0 then raise exception 'PATCH_NOT_APPLIED';end if;
 body:=replace(body,old,'if (r.set_status or exists(select 1 from uc_bill_amount_changes b where b.payment_id=pay.id and b.made_paid)) and pay.status=''transferred'' then');
 execute body;
end $p$;
grant execute on function public.uc_bill_amount_action(text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;

-- Check: should say true.
select 'bill amount change' as what, to_regprocedure('public.uc_bill_amount_action(text,text,jsonb)') is not null
 and pg_get_functiondef('public.uc_tally_out_unpay(uuid,text)'::regprocedure) like '%uc_bill_amount_changes%' as ok;

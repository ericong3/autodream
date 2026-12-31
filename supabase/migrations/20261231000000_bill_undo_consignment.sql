-- Car page ⋯ (Director), repair or car cost bill still to pay:
-- 1. Change amount now also works on a consignment car, until its dealer deal is approved
--    (not a deal's own bill). Investor cars still use their own page.
-- 2. Undo repair: a repair keyed by mistake (e.g. twice) and its bill go together:
--    the bill and the repair are removed, its books entries voided, a log kept on the car.
--    Only while not paid (no bank money, no confirmed invoice), and not once the deal is approved.
-- Patches the LIVE uc_bill_amount_action (renamed _core) and wraps it.
begin;
create table public.uc_bill_undos(
 id uuid primary key default gen_random_uuid(),
 payment_id text not null,
 car_id text not null references cars(id),
 repair_id text,
 cents bigint not null check (cents>=0),
 reason text not null check (length(reason) between 3 and 300),
 payment jsonb not null,
 repair jsonb,
 journal_ids text[] not null default '{}',
 undone_by text not null references garage_building_staff(id),
 undone_at timestamptz not null default now()
);
create index uc_bill_undos_car on public.uc_bill_undos(car_id);
alter table public.uc_bill_undos enable row level security;
revoke all on public.uc_bill_undos from public,anon,authenticated,service_role;
create trigger uc_bill_undos_fixed before update or delete on public.uc_bill_undos for each row execute function uc_investor_immutable();
create trigger uc_bill_undos_no_truncate before truncate on public.uc_bill_undos execute function uc_investor_immutable();

-- A consignment car's bill is still free to change while its deal is not approved
-- and the bill is not one of the deal's own bills.
create function public.uc_bill_consignment_locked(p_payment text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from payments p join uc_consignment_cases k on k.car_id=p.car_id where p.id=p_payment
  and (k.approved_at is not null or p.id in (k.customer_payment_id,k.loan_payment_id,k.lender_payment_id,k.dealer_payment_id,k.recovery_payment_id)
   or exists(select 1 from uc_consignment_bill_sources s where s.payment_id=p.id)))
$$;
revoke all on function public.uc_bill_consignment_locked(text) from public,anon,authenticated,service_role;

do $$
declare src text; patched text;
begin
 alter function public.uc_bill_amount_action(text,text,jsonb) rename to uc_bill_amount_action_core;
 src:=pg_get_functiondef('public.uc_bill_amount_action_core(text,text,jsonb)'::regprocedure);
 patched:=replace(src,
  $a$or c.consignment is not null and c.consignment<>'null'::jsonb or exists(select 1 from uc_consignment_cases where car_id=c.id) then raise exception 'BILL_OWN_PAGE';end if;$a$,
  $b$or uc_bill_consignment_locked(pay.id) then raise exception 'BILL_OWN_PAGE';end if;$b$);
 if patched=src then raise exception 'PATCH_1_NOT_APPLIED';end if;
 src:=patched;
 patched:=replace(src,
  $a$perform set_config('autodream.bill_amount',txid_current()::text||':'||pay.id,true);$a$,
  $b$perform set_config('autodream.bill_amount',txid_current()::text||':'||pay.id,true);perform set_config('autodream.consignment_write',txid_current()::text||':'||c.id,true);$b$);
 if patched=src then raise exception 'PATCH_2_NOT_APPLIED';end if;
 execute patched;
end $$;
revoke all on function public.uc_bill_amount_action_core(text,text,jsonb) from public,anon,authenticated,service_role;

create function public.uc_bill_undo(p_actor text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;pay payments;c cars;r repairs;why text;rid text;blocker text;jids text[];u uc_bill_undos;
begin
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.role='director' and actor.business_access in ('used_car','both'),false) then raise exception 'NOT_ALLOWED';end if;
 if coalesce(p_data->>'paymentId','')!~'^[A-Za-z0-9_:-]{1,180}$' then raise exception 'INVALID';end if;
 why:=trim(coalesce(p_data->>'reason',''));if length(why) not between 3 and 300 or why~'[[:cntrl:]]' then raise exception 'REASON_REQUIRED';end if;
 select * into pay from payments where id=p_data->>'paymentId' for update;
 if pay.id is null then raise exception 'BILL_NOT_FOUND';end if;
 if pay.type<>'repair' then raise exception 'BILL_TYPE_NOT_ALLOWED';end if;
 select * into c from cars where id=pay.car_id for update;
 if c.id is null then raise exception 'BILL_NOT_FOUND';end if;
 if exists(select 1 from uc_investor_cars where car_id=c.id) or c.investor_id is not null or coalesce(to_jsonb(c)->>'investor_tagged','false')='true'
  or coalesce((to_jsonb(pay)->>'obligation_replaced')::boolean,false) or exists(select 1 from uc_company_bill_adjustments where root_payment_id=pay.id)
  or uc_bill_consignment_locked(pay.id) then raise exception 'BILL_OWN_PAGE';end if;
 if pay.status<>'pending' or uc_company_paid_cents(pay.id)>0 or exists(select 1 from uc_tally_out_pays where payment_id=pay.id) then raise exception 'BILL_ALREADY_PAID';end if;
 if exists(select 1 from uc_company_payment_documents where payment_id=pay.id) then raise exception 'BILL_HAS_DOCUMENTS';end if;
 if exists(select 1 from uc_bill_amount_changes where payment_id=pay.id) then raise exception 'BILL_WAS_CHANGED';end if;
 blocker:=uc_doc_bill_blocker(pay.id);if blocker is not null then raise exception '%',blocker;end if;
 rid:=nullif(to_jsonb(pay)->>'repair_job_id','');
 if rid is not null then select * into r from repairs where id=rid and car_id=c.id for update;end if;
 perform set_config('autodream.consignment_write',txid_current()::text||':'||c.id,true);
 perform set_config('autodream.company_bank_payment',txid_current()::text||':'||pay.id,true);
 -- Books: the cost entry (and anything else on this bill) is voided, not deleted.
 with v as (update journal_entries set voided=true,voided_by=p_actor,voided_at=now(),void_reason='Repair undone: '||why
  where source_id=pay.id and not coalesce(voided,false) returning id) select coalesce(array_agg(id),'{}') into jids from v;
 delete from payments where id=pay.id;
 if r.id is not null then delete from repairs where id=r.id;end if;
 perform set_config('autodream.company_bank_payment','',true);
 perform set_config('autodream.consignment_write','',true);
 insert into uc_bill_undos(payment_id,car_id,repair_id,cents,reason,payment,repair,journal_ids,undone_by)
  values(pay.id,c.id,r.id,uc_commission_cents(to_jsonb(pay)->'amount'),why,to_jsonb(pay),case when r.id is null then null else to_jsonb(r) end,jids,p_actor) returning * into u;
 return jsonb_build_object('undo',jsonb_build_object('id',u.id,'paymentId',u.payment_id,'repairId',u.repair_id,'cents',u.cents),
  'paymentId',pay.id,'repairId',r.id,'journalIds',to_jsonb(jids),
  'car',(select to_jsonb(x) from cars x where id=c.id));
end $$;
revoke all on function public.uc_bill_undo(text,jsonb) from public,anon,authenticated,service_role;

create function public.uc_bill_amount_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb;
begin
 if p_action='bill_undo' then return uc_bill_undo(p_actor,p_data);end if;
 r:=uc_bill_amount_action_core(p_actor,p_action,p_data);
 if p_action='bill_changes' then
  r:=r||jsonb_build_object('undos',coalesce((select jsonb_agg(jsonb_build_object('id',x.id,'paymentId',x.payment_id,'cents',x.cents,'reason',x.reason,
   'name',coalesce(x.repair->>'type_of_repair','Repair')||coalesce(' · '||(x.payment->>'recipient_name'),''),
   'by',(select name from garage_building_staff where id=x.undone_by),'at',x.undone_at) order by x.undone_at desc) from uc_bill_undos x where x.car_id=p_data->>'carId'),'[]'::jsonb));
 end if;
 return r;
end $$;
revoke all on function public.uc_bill_amount_action(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.uc_bill_amount_action(text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;

-- Check: should say true.
select 'bill undo + consignment' as what,
 to_regprocedure('public.uc_bill_undo(text,jsonb)') is not null
 and position('uc_bill_consignment_locked(pay.id)' in pg_get_functiondef('public.uc_bill_amount_action_core(text,text,jsonb)'::regprocedure))>0
 and position('autodream.consignment_write' in pg_get_functiondef('public.uc_bill_amount_action_core(text,text,jsonb)'::regprocedure))>0 as ok;

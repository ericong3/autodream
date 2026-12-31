-- Bonus campaign (Eric yes, 31 Dec): confirm a month any time, also before it ends.
-- 1. Confirm allowed for the current month too (a month in the future still waits).
-- 2. A confirmed month shows "changed" when the cars delivered in that month are no longer
--    the confirmed ones (live count beside the saved one). The saved result never changes by itself.
-- 3. Undo confirm (Director): while no bonus of that month is paid and its payroll month is not
--    confirmed. Removes the pending bonuses, voids the bonus books entry, keeps a log.
--    Then the month can be confirmed again with the new count.
-- Patches the LIVE functions; nothing is paid or moved by this script.
begin;
create table public.uc_bonus_unconfirms(
 id uuid primary key default gen_random_uuid(),
 campaign_id uuid not null references used_car_bonus_campaigns(id),
 month text not null check (month ~ '^20[0-9]{2}-(0[1-9]|1[0-2])$'),
 snapshot jsonb not null,
 confirmed_by text,
 confirmed_at timestamptz,
 payments jsonb not null default '[]',
 journal_id text,
 undone_by text not null references garage_building_staff(id),
 undone_at timestamptz not null default now()
);
alter table public.uc_bonus_unconfirms enable row level security;
revoke all on public.uc_bonus_unconfirms from public,anon,authenticated,service_role;
create trigger uc_bonus_unconfirms_fixed before update or delete on public.uc_bonus_unconfirms for each row execute function uc_investor_immutable();

do $$
declare src text; patched text;
begin
 -- 1. Confirm in the current month too.
 src:=pg_get_functiondef('public.used_car_bonus_campaign_core(text,text,jsonb)'::regprocedure);
 patched:=replace(src,$a$if p_data->>'month'>=current_month then raise exception 'FUTURE_MONTH';end if;$a$,$b$if p_data->>'month'>current_month then raise exception 'FUTURE_MONTH';end if;$b$);
 if patched=src then raise exception 'PATCH_1_NOT_APPLIED';end if;
 execute patched;
 -- 2. The live count can be read for a confirmed month (only when asked, inside this transaction).
 src:=pg_get_functiondef('public.used_car_bonus_preview(uuid,text)'::regprocedure);
 if (length(src)-length(replace(src,'if found then return result;end if;','')))/length('if found then return result;end if;')<>1 then raise exception 'PATCH_2_NOT_UNIQUE';end if;
 patched:=replace(src,'if found then return result;end if;',$b$if found and current_setting('autodream.bonus_live',true) is distinct from txid_current()::text then return result;end if;$b$);
 execute patched;
 -- 3. Confirm again after an Undo: the old (voided) books entry keeps its name, the new one gets its own.
 src:=pg_get_functiondef('public.used_car_bonus_post_payroll(text,uuid,text)'::regprocedure);
 patched:=replace(src,$a$jid:='bonus-accrual:'||p_campaign||':'||p_month;$a$,$b$jid:='bonus-accrual:'||p_campaign||':'||p_month;if exists(select 1 from journal_entries where id=jid) then jid:=jid||':'||substr(md5(clock_timestamp()::text),1,8);end if;$b$);
 if patched=src then raise exception 'PATCH_3_NOT_APPLIED';end if;
 execute patched;
 alter function public.used_car_bonus_campaign(text,text,jsonb) rename to used_car_bonus_campaign_post;
end $$;
revoke all on function public.used_car_bonus_campaign_post(text,text,jsonb) from public,anon,authenticated,service_role;

create function public.used_car_bonus_campaign(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare result jsonb;live jsonb;cid uuid;m text;frozen used_car_bonus_months;pids text[];jid text;old_context text;
begin
 if p_action='unconfirm_month' then
  perform 1 from garage_building_staff where id=p_actor and enabled and registration_status='active' and role='director' and business_access in ('used_car','both') for share;
  if not found then raise exception 'NOT_ALLOWED';end if;
  if coalesce(p_data->>'id','')!~'^[0-9a-fA-F-]{36}$' or coalesce(p_data->>'month','')!~'^20[0-9]{2}-(0[1-9]|1[0-2])$' then raise exception 'INVALID';end if;
  cid:=(p_data->>'id')::uuid;m:=p_data->>'month';
  perform 1 from used_car_bonus_campaigns where id=cid for update;
  select * into frozen from used_car_bonus_months where campaign_id=cid and month=m for update;
  if frozen.campaign_id is null then raise exception 'BONUS_NOT_CONFIRMED';end if;
  select coalesce(array_agg(id),'{}') into pids from payments where bonus_campaign_id=cid and bonus_month=m;
  if exists(select 1 from payments where id=any(pids) and status<>'pending')
   or exists(select 1 from uc_company_bank_allocations where payment_id=any(pids))
   or exists(select 1 from uc_tally_out_pays where payment_id=any(pids)) then raise exception 'BONUS_PAID';end if;
  if exists(select 1 from payroll_months where payment_ids && pids) then raise exception 'PAYROLL_LOCKED';end if;
  select journal_id into jid from used_car_bonus_payroll_postings where campaign_id=cid and month=m;
  insert into uc_bonus_unconfirms(campaign_id,month,snapshot,confirmed_by,confirmed_at,payments,journal_id,undone_by)
   values(cid,m,frozen.snapshot,frozen.confirmed_by,frozen.confirmed_at,coalesce((select jsonb_agg(to_jsonb(p)) from payments p where id=any(pids)),'[]'::jsonb),jid,p_actor);
  old_context:=current_setting('app.used_car_bonus_posting',true);perform set_config('app.used_car_bonus_posting','1',true);
  delete from used_car_bonus_payroll_postings where campaign_id=cid and month=m;
  if jid is not null then update journal_entries set voided=true,voided_by=p_actor,voided_at=now(),void_reason='Bonus confirm undone' where id=jid and not coalesce(voided,false);end if;
  delete from payments where id=any(pids);
  delete from used_car_bonus_months where campaign_id=cid and month=m;
  perform set_config('app.used_car_bonus_posting',coalesce(old_context,''),true);
  return used_car_bonus_payroll_snapshot(used_car_bonus_preview(cid,m),cid,m)||jsonb_build_object('undone',true,'removedPaymentIds',to_jsonb(pids),'voidedJournalId',jid);
 end if;
 result:=used_car_bonus_campaign_post(p_actor,p_action,p_data);
 if p_action in ('preview','confirm_month','confirm_and_post','post_payroll') and coalesce((result->>'confirmed')::boolean,false) then
  perform set_config('autodream.bonus_live',txid_current()::text,true);
  live:=used_car_bonus_preview((p_data->>'id')::uuid,p_data->>'month');
  perform set_config('autodream.bonus_live','',true);
  result:=result||jsonb_build_object('liveUnits',live->'units','livePool',live->'pool',
   'changed',(select coalesce(jsonb_agg(x->>'id' order by x->>'id'),'[]') from jsonb_array_elements(live->'cars') x) is distinct from (select coalesce(jsonb_agg(x->>'id' order by x->>'id'),'[]') from jsonb_array_elements(result->'cars') x)
    or (live->>'pool')::numeric is distinct from (result->>'pool')::numeric);
 end if;
 return result;
end $$;
revoke all on function public.used_car_bonus_campaign(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.used_car_bonus_campaign(text,text,jsonb) to service_role;
notify pgrst,'reload schema';
commit;

-- Check: should say true.
select 'bonus early confirm' as what,
 position($x$'month'>current_month$x$ in pg_get_functiondef('public.used_car_bonus_campaign_core(text,text,jsonb)'::regprocedure))>0
 and position('autodream.bonus_live' in pg_get_functiondef('public.used_car_bonus_preview(uuid,text)'::regprocedure))>0
 and position('unconfirm_month' in pg_get_functiondef('public.used_car_bonus_campaign(text,text,jsonb)'::regprocedure))>0 as ok;

-- Undo a Director's answer on a salesman's payment (Director only).
-- Used by Accounting > Money in ("Save car", then Undo).
--  * Confirmed: the money record is undone the normal way (bank line removed,
--    books entry voided, car back to waiting when nothing else says the money
--    is in) and the payment goes back to "waiting".
--  * Sent back: the payment goes back to "waiting" (refused when the salesman
--    already sent the same slip again).
-- Nothing is deleted from the payment: a copy of the old answer is kept in
-- uc_payment_claim_undos. Any other change to a payment is still refused.
begin;
do $$ begin
 if to_regprocedure('public.uc_payment_claim_action(text,text,jsonb)') is null or to_regprocedure('public.uc_money_received_action(text,text,jsonb)') is null
  or to_regclass('public.uc_money_received_undone') is null or to_regprocedure('public.uc_investor_immutable()') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

create table public.uc_payment_claim_undos(
 id uuid primary key default gen_random_uuid(),
 claim_id uuid not null references uc_payment_claims(id),
 was_state text not null check(was_state in ('confirmed','sent_back')),
 was_reviewed_by text,
 was_reviewed_at timestamptz not null,
 was_reason text,
 was_money_id uuid,
 reason text not null check(length(reason) between 1 and 300),
 undone_by text not null references garage_building_staff(id),
 undone_at timestamptz not null default now());
create index uc_payment_claim_undos_claim on uc_payment_claim_undos(claim_id);
create trigger uc_payment_claim_undos_fixed before update or delete on uc_payment_claim_undos for each row execute function uc_investor_immutable();
create trigger uc_payment_claim_undos_no_truncate before truncate on uc_payment_claim_undos execute function uc_investor_immutable();
alter table uc_payment_claim_undos enable row level security;
revoke all on uc_payment_claim_undos from public,anon,authenticated,service_role;

-- The answer once; or back to waiting, only inside this Undo.
create or replace function public.uc_payment_claims_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare a jsonb:=to_jsonb(new);b jsonb:=to_jsonb(old);r text[]:=array['state','reviewed_by','reviewed_at','reason','money_id'];
begin
 if tg_op='UPDATE' and old.state='waiting' and new.state in ('confirmed','sent_back') and (a-r)=(b-r) then return new;end if;
 if tg_op='UPDATE' and old.state in ('confirmed','sent_back') and new.state='waiting'
  and new.reviewed_by is null and new.reviewed_at is null and new.reason is null and new.money_id is null and (a-r)=(b-r)
  and current_setting('autodream.claim_undo',true)=txid_current()::text||':'||old.id::text then return new;end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;

alter function uc_payment_claim_action(text,text,jsonb) rename to uc_payment_claim_before_undo;
create function public.uc_payment_claim_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;k uc_payment_claims;why text;cid uuid;was uc_payment_claims;
begin
 if p_action<>'undo' then return uc_payment_claim_before_undo(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and actor.role='director',false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) x where x not in ('id','reason'))
  or jsonb_typeof(p_data->'reason') is distinct from 'string' then raise exception 'INVALID';end if;
 why:=trim(p_data->>'reason');
 if length(why) not between 1 and 300 then raise exception 'REASON_REQUIRED';end if;
 cid:=case when coalesce(p_data->>'id','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (p_data->>'id')::uuid end;
 if cid is null then raise exception 'INVALID';end if;
 select * into k from uc_payment_claims where id=cid;
 if k.id is null then raise exception 'NOT_ALLOWED';end if;
 -- Same lock as a new payment on this car, so the slip check below is safe.
 perform pg_advisory_xact_lock(hashtextextended('payment-claim-car:'||k.car_id,0));
 select * into k from uc_payment_claims where id=cid for update;
 -- Pressed twice: already waiting.
 if k.state='waiting' then return jsonb_build_object('claim',uc_payment_claim_view(k));end if;
 if k.state='sent_back' and exists(select 1 from uc_payment_claims x where x.car_id=k.car_id and x.slip_sha256=k.slip_sha256 and x.id<>k.id and x.state<>'sent_back') then raise exception 'SENT_AGAIN';end if;
 was:=k;
 insert into uc_payment_claim_undos(claim_id,was_state,was_reviewed_by,was_reviewed_at,was_reason,was_money_id,reason,undone_by)
  values(k.id,k.state,k.reviewed_by,k.reviewed_at,k.reason,k.money_id,why,p_actor);
 perform set_config('autodream.claim_undo',txid_current()::text||':'||k.id::text,true);
 update uc_payment_claims set state='waiting',reviewed_by=null,reviewed_at=null,reason=null,money_id=null where id=k.id returning * into k;
 perform set_config('autodream.claim_undo','',true);
 -- The money it made: undone the normal way (same checks: not matched, no deductions, no notes).
 if was.state='confirmed' then
  perform uc_money_received_action(p_actor,'undo',jsonb_build_object('id',was.money_id::text,'reason',left('Payment undo: '||why,300)));
 end if;
 return jsonb_build_object('claim',uc_payment_claim_view(k));
end $$;

revoke all on function uc_payment_claims_guard(),uc_payment_claim_before_undo(text,text,jsonb),uc_payment_claim_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_payment_claim_action(text,text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;

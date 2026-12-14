-- Tally (Director): every receipt the Director approved, checked one by one against the
-- bank statement. The Director's answer per receipt is saved here:
--   same   = this bank line received it (a bank line can hold several receipts, never
--            more than its amount)
--   wait   = not in the bank yet (with why)
--   reject = the receipt was wrong: it is undone the normal way (money off the car, books
--            entry voided) and sent back to the salesman with the reason
-- 'same' and 'wait' only save the answer: no money moves, no books entry, the Bank check
-- line is not changed. Nothing is deleted: Undo keeps the old answer as history.
begin;
do $$ begin
 if to_regprocedure('public.uc_payment_claim_action(text,text,jsonb)') is null or to_regclass('public.uc_payment_claims') is null
  or to_regclass('public.bank_transactions') is null or to_regprocedure('public.uc_payment_claim_before_undo(text,text,jsonb)') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

create table public.uc_tally_marks(
 id uuid primary key default gen_random_uuid(),
 claim_id uuid not null references uc_payment_claims(id),
 kind text not null check (kind in ('same','wait','reject')),
 line_id text references bank_transactions(id),
 why text check (why is null or length(why) between 1 and 300),
 marked_by text not null references garage_building_staff(id),
 marked_at timestamptz not null default now(),
 undone_by text references garage_building_staff(id),
 undone_at timestamptz,
 check ((kind='same')=(line_id is not null)),
 check (kind='same' or why is not null)
);
-- One answer in force per receipt; undone ones stay as history.
create unique index uc_tally_marks_one on public.uc_tally_marks(claim_id) where undone_at is null and kind<>'reject';
create index uc_tally_marks_line on public.uc_tally_marks(line_id) where undone_at is null;
alter table public.uc_tally_marks enable row level security;
revoke all on public.uc_tally_marks from public,anon,authenticated,service_role;

-- Written once; the only change allowed later is Undo (once).
create function public.uc_tally_marks_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare a jsonb:=to_jsonb(new);b jsonb:=to_jsonb(old);r text[]:=array['undone_by','undone_at'];
begin
 if tg_op='UPDATE' and old.undone_at is null and old.kind<>'reject' and new.undone_at is not null and new.undone_by is not null and (a-r)=(b-r) then return new;end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;
create trigger uc_tally_marks_fixed before update or delete on uc_tally_marks for each row execute function uc_tally_marks_guard();
create trigger uc_tally_marks_no_truncate before truncate on uc_tally_marks execute function uc_investor_immutable();

create function public.uc_tally_mark_view(t uc_tally_marks) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('id',t.id,'claimId',t.claim_id,'kind',t.kind,'lineId',t.line_id,'why',t.why,
  'by',(select name from garage_building_staff where id=t.marked_by),'at',t.marked_at) $$;

alter function uc_payment_claim_action(text,text,jsonb) rename to uc_payment_claim_before_tally;
create function public.uc_payment_claim_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;k uc_payment_claims;t uc_tally_marks;ln bank_transactions;cid uuid;mid uuid;used bigint;line_cents bigint;w text;
begin
 if p_action not in ('tally','tally_mark','tally_undo','tally_reject') then return uc_payment_claim_before_tally(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both')
   and (actor.role='director' or actor.role='admin' and p_action='tally'),false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'INVALID';end if;

 if p_action='tally' then
  if exists(select 1 from jsonb_object_keys(p_data)) then raise exception 'INVALID';end if;
  -- Every approved receipt, plus the receipts rejected from here (for the Rejected list).
  return jsonb_build_object(
   'claims',coalesce((select jsonb_agg(uc_payment_claim_view(x) order by x.paid_on,x.submitted_at) from uc_payment_claims x
     where x.state='confirmed' or exists(select 1 from uc_tally_marks r where r.claim_id=x.id and r.kind='reject')),'[]'::jsonb),
   'marks',coalesce((select jsonb_agg(uc_tally_mark_view(m) order by m.marked_at) from uc_tally_marks m where m.undone_at is null),'[]'::jsonb));
 end if;

 if p_action='tally_undo' then
  if exists(select 1 from jsonb_object_keys(p_data) x where x<>'id') then raise exception 'INVALID';end if;
  mid:=case when coalesce(p_data->>'id','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (p_data->>'id')::uuid end;
  select * into t from uc_tally_marks where id=mid for update;
  if t.id is null or t.kind='reject' then raise exception 'NOT_ALLOWED';end if;
  -- Pressed twice: already undone.
  if t.undone_at is not null then return jsonb_build_object('undone',true,'id',t.id);end if;
  update uc_tally_marks set undone_by=p_actor,undone_at=now() where id=t.id;
  return jsonb_build_object('undone',true,'id',t.id);
 end if;

 cid:=case when coalesce(p_data->>'claimId','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (p_data->>'claimId')::uuid end;
 if cid is null then raise exception 'INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('tally-claim:'||cid::text,0));
 select * into k from uc_payment_claims where id=cid;
 if k.id is null or k.state<>'confirmed' then raise exception 'NOT_CONFIRMED';end if;
 if exists(select 1 from uc_tally_marks m where m.claim_id=cid and m.undone_at is null and m.kind<>'reject') then raise exception 'ALREADY_ANSWERED';end if;

 if p_action='tally_reject' then
  if exists(select 1 from jsonb_object_keys(p_data) x where x not in ('claimId','reason')) or jsonb_typeof(p_data->'reason') is distinct from 'string' then raise exception 'INVALID';end if;
  w:=trim(p_data->>'reason');
  if length(w) not between 1 and 300 then raise exception 'REASON_REQUIRED';end if;
  insert into uc_tally_marks(claim_id,kind,why,marked_by) values(cid,'reject',w,p_actor) returning * into t;
  -- The normal Undo (money off the car, books entry voided, same checks), then back to the salesman.
  perform uc_payment_claim_before_tally(p_actor,'undo',jsonb_build_object('id',cid::text,'reason',left('Tally reject: '||w,300)));
  perform uc_payment_claim_before_tally(p_actor,'send_back',jsonb_build_object('id',cid::text,'reason',w));
  return jsonb_build_object('mark',uc_tally_mark_view(t));
 end if;

 -- tally_mark
 if exists(select 1 from jsonb_object_keys(p_data) x where x not in ('claimId','kind','lineId','why')) or p_data->>'kind' not in ('same','wait') then raise exception 'INVALID';end if;
 if p_data->>'kind'='wait' then
  w:=trim(coalesce(p_data->>'why',''));
  if jsonb_typeof(p_data->'why') is distinct from 'string' or length(w) not between 1 and 300 or p_data ? 'lineId' then raise exception 'INVALID';end if;
  insert into uc_tally_marks(claim_id,kind,why,marked_by) values(cid,'wait',w,p_actor) returning * into t;
  return jsonb_build_object('mark',uc_tally_mark_view(t));
 end if;
 if p_data ? 'why' or coalesce(p_data->>'lineId','')!~'^[A-Za-z0-9_.:-]{1,200}$' then raise exception 'INVALID';end if;
 perform pg_advisory_xact_lock(hashtextextended('tally-line:'||(p_data->>'lineId'),0));
 select * into ln from bank_transactions where id=p_data->>'lineId';
 if ln.id is null or ln.direction<>'credit' then raise exception 'LINE_NOT_MONEY_IN';end if;
 line_cents:=round(ln.amount*100)::bigint;
 select coalesce(sum(x.amount_cents),0) into used from uc_tally_marks m join uc_payment_claims x on x.id=m.claim_id where m.line_id=ln.id and m.undone_at is null and m.kind='same';
 if used+k.amount_cents>line_cents then raise exception 'LINE_TOO_SMALL';end if;
 insert into uc_tally_marks(claim_id,kind,line_id,marked_by) values(cid,'same',ln.id,p_actor) returning * into t;
 return jsonb_build_object('mark',uc_tally_mark_view(t));
end $$;

revoke all on function uc_tally_marks_guard(),uc_tally_mark_view(uc_tally_marks),uc_payment_claim_before_tally(text,text,jsonb),uc_payment_claim_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_payment_claim_action(text,text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;

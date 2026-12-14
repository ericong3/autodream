-- Tally: one receipt can be received by SEVERAL bank lines (e.g. cash 46,000.00 + transfer 47.58
-- = receipt 46,047.58). The Director ticks the lines; they must add up exactly to the receipt.
-- One line can still hold several receipts (never more than its amount).
-- Still only saves the answer: no money moves, no books entry, the Bank check line is not changed.
begin;
do $$ begin
 if to_regclass('public.uc_tally_marks') is null or to_regprocedure('public.uc_payment_claim_before_tally(text,text,jsonb)') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

-- Which bank lines received each Same answer, and how much of each line.
create table public.uc_tally_mark_lines(
 mark_id uuid not null references uc_tally_marks(id),
 line_id text not null references bank_transactions(id),
 cents bigint not null check (cents>0),
 primary key(mark_id,line_id)
);
create index uc_tally_mark_lines_line on public.uc_tally_mark_lines(line_id);
alter table public.uc_tally_mark_lines enable row level security;
revoke all on public.uc_tally_mark_lines from public,anon,authenticated,service_role;
create function public.uc_tally_mark_lines_fixed() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin raise exception 'IMMUTABLE_HISTORY';end $$;
create trigger uc_tally_mark_lines_fixed before update or delete on uc_tally_mark_lines for each row execute function uc_tally_mark_lines_fixed();
create trigger uc_tally_mark_lines_no_truncate before truncate on uc_tally_mark_lines execute function uc_investor_immutable();

-- Answers already given: one line each, for the receipt's amount.
insert into uc_tally_mark_lines(mark_id,line_id,cents)
select m.id,m.line_id,c.amount_cents from uc_tally_marks m join uc_payment_claims c on c.id=m.claim_id where m.kind='same' and m.line_id is not null;

create or replace function public.uc_tally_mark_view(t uc_tally_marks) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('id',t.id,'claimId',t.claim_id,'kind',t.kind,'lineId',t.line_id,'why',t.why,
  'lines',coalesce((select jsonb_agg(jsonb_build_object('lineId',l.line_id,'cents',l.cents) order by l.line_id) from uc_tally_mark_lines l where l.mark_id=t.id),'[]'::jsonb),
  'by',(select name from garage_building_staff where id=t.marked_by),'at',t.marked_at) $$;

create or replace function public.uc_payment_claim_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;k uc_payment_claims;t uc_tally_marks;ln bank_transactions;cid uuid;mid uuid;used bigint;line_cents bigint;w text;ids text[];lid text;rooms bigint[]:='{}';total bigint:=0;i int;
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
 if exists(select 1 from jsonb_object_keys(p_data) x where x not in ('claimId','kind','lineId','lineIds','why')) or p_data->>'kind' not in ('same','wait') then raise exception 'INVALID';end if;
 if p_data->>'kind'='wait' then
  w:=trim(coalesce(p_data->>'why',''));
  if jsonb_typeof(p_data->'why') is distinct from 'string' or length(w) not between 1 and 300 or p_data ? 'lineId' or p_data ? 'lineIds' then raise exception 'INVALID';end if;
  insert into uc_tally_marks(claim_id,kind,why,marked_by) values(cid,'wait',w,p_actor) returning * into t;
  return jsonb_build_object('mark',uc_tally_mark_view(t));
 end if;
 -- Same: one bank line (lineId), or several lines that together received it (lineIds).
 if p_data ? 'why' or (p_data ? 'lineId')=(p_data ? 'lineIds') then raise exception 'INVALID';end if;
 if p_data ? 'lineId' then ids:=array[p_data->>'lineId'];
 else
  if jsonb_typeof(p_data->'lineIds') is distinct from 'array' or jsonb_array_length(p_data->'lineIds') not between 2 and 6 then raise exception 'INVALID';end if;
  if exists(select 1 from jsonb_array_elements(p_data->'lineIds') e where jsonb_typeof(e) is distinct from 'string') then raise exception 'INVALID';end if;
  select array_agg(e order by e) into ids from jsonb_array_elements_text(p_data->'lineIds') e;
  if (select count(distinct e) from unnest(ids) e)<>cardinality(ids) then raise exception 'INVALID';end if;
 end if;
 foreach lid in array ids loop
  if coalesce(lid,'')!~'^[A-Za-z0-9_.:-]{1,200}$' then raise exception 'INVALID';end if;
  perform pg_advisory_xact_lock(hashtextextended('tally-line:'||lid,0));
  select * into ln from bank_transactions where id=lid;
  if ln.id is null or ln.direction<>'credit' then raise exception 'LINE_NOT_MONEY_IN';end if;
  line_cents:=round(ln.amount*100)::bigint;
  select coalesce(sum(l.cents),0) into used from uc_tally_mark_lines l join uc_tally_marks m on m.id=l.mark_id where l.line_id=ln.id and m.undone_at is null and m.kind='same';
  rooms:=rooms||(line_cents-used);total:=total+(line_cents-used);
  if line_cents-used<=0 then raise exception 'LINE_TOO_SMALL';end if;
 end loop;
 if cardinality(ids)=1 then
  -- One line: the receipt can be part of a bigger line (a cash deposit holding several slips).
  if k.amount_cents>rooms[1] then raise exception 'LINE_TOO_SMALL';end if;
  rooms[1]:=k.amount_cents;
 elsif total<>k.amount_cents then raise exception 'LINES_DO_NOT_ADD_UP';
 end if;
 insert into uc_tally_marks(claim_id,kind,line_id,marked_by) values(cid,'same',ids[1],p_actor) returning * into t;
 for i in 1..cardinality(ids) loop insert into uc_tally_mark_lines(mark_id,line_id,cents) values(t.id,ids[i],rooms[i]);end loop;
 return jsonb_build_object('mark',uc_tally_mark_view(t));
end $$;


revoke all on function uc_tally_mark_lines_fixed(),uc_tally_mark_view(uc_tally_marks),uc_payment_claim_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_payment_claim_action(text,text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;

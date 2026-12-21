-- Money in › Deposit back ties to the money-out Deposit it returns (owes 0 when all back).
-- Undo of the money in unties it; the money-out Deposit cannot be undone while money in is tied.
do $$ declare c text;
begin
 for c in select conname from pg_constraint where conrelid='public.uc_tally_in'::regclass and contype='c' and pg_get_constraintdef(oid) like '%tie_id IS NULL%' loop
  execute format('alter table public.uc_tally_in drop constraint %I',c);
 end loop;
end $$;
alter table public.uc_tally_in add constraint uc_tally_in_tie_check check (kind in ('passed_on','refund','deposit_back') or tie_id is null);

create or replace function public.uc_tally_in_action_link(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;t uc_tally_in;o uc_tally_out;ln bank_transactions;mid uuid;k text;v_car text;v_tie uuid;v_note text;v_why text;line_cents bigint;open_cents bigint;
begin
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both')
   and (actor.role='director' or actor.role='admin' and p_action='oin_list'),false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'INVALID';end if;

 if p_action='oin_list' then
  if exists(select 1 from jsonb_object_keys(p_data)) then raise exception 'INVALID';end if;
  return jsonb_build_object(
   'answers',coalesce((select jsonb_agg(uc_tally_in_view(a) order by a.marked_at) from uc_tally_in a where a.undone_at is null),'[]'::jsonb),
   'receiptLines',coalesce((select jsonb_agg(x) from uc_tally_in_receipt_lines() x),'[]'::jsonb));
 end if;

 if p_action='oin_undo' then
  if exists(select 1 from jsonb_object_keys(p_data) z where z<>'id') then raise exception 'INVALID';end if;
  mid:=case when coalesce(p_data->>'id','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (p_data->>'id')::uuid end;
  select * into t from uc_tally_in where id=mid for update;
  if t.id is null then raise exception 'NOT_ALLOWED';end if;
  if t.undone_at is null then update uc_tally_in set undone_by=p_actor,undone_at=now() where id=t.id;end if;
  return jsonb_build_object('undone',true,'id',t.id);
 end if;

 if p_action<>'oin_mark' then raise exception 'INVALID';end if;
 if exists(select 1 from jsonb_object_keys(p_data) z where z not in ('lineId','kind','carId','tieId','note','why')) then raise exception 'INVALID';end if;
 k:=p_data->>'kind';
 if k is null or k not in ('customer_car','passed_on','loan_payout','dealer_paid','refund','garage','deposit_back','director_in','capital','investor','other','wait') then raise exception 'INVALID';end if;
 -- Same lock as money out: a tie is never used twice at the same time.
 perform pg_advisory_xact_lock(hashtextextended('tally-out',0));
 select * into ln from bank_transactions where id=p_data->>'lineId';
 if ln.id is null then raise exception 'INVALID';end if;
 if ln.direction is distinct from 'credit' then raise exception 'LINE_NOT_MONEY_IN';end if;
 if exists(select 1 from uc_tally_in where line_id=ln.id and undone_at is null) then raise exception 'ALREADY_ANSWERED';end if;
 if exists(select 1 from uc_tally_in_receipt_lines() x where x=ln.id) then raise exception 'LINE_HAS_RECEIPT';end if;
 line_cents:=round(abs(ln.amount)*100)::bigint;
 if p_data ? 'note' and (jsonb_typeof(p_data->'note')<>'string' or length(p_data->>'note')>300) then raise exception 'INVALID';end if;
 if p_data ? 'why' and (jsonb_typeof(p_data->'why')<>'string' or length(p_data->>'why')>300) then raise exception 'INVALID';end if;
 v_note:=nullif(btrim(coalesce(p_data->>'note','')),'');
 v_why:=nullif(btrim(coalesce(p_data->>'why','')),'');
 if (k='wait')<>(v_why is not null) then raise exception 'INVALID';end if;
 if k='other' and v_note is null then raise exception 'INVALID';end if;

 if p_data ? 'carId' then
  if k not in ('customer_car','loan_payout','dealer_paid') or jsonb_typeof(p_data->'carId')<>'string' then raise exception 'INVALID';end if;
  v_car:=p_data->>'carId';
  if not exists(select 1 from cars where cars.id=v_car) then raise exception 'BILL_NOT_FOUND';end if;
 end if;
 if k in ('customer_car','loan_payout') and v_car is null then raise exception 'INVALID';end if;

 if p_data ? 'tieId' then
  if k not in ('passed_on','refund','deposit_back') then raise exception 'INVALID';end if;
  v_tie:=case when coalesce(p_data->>'tieId','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (p_data->>'tieId')::uuid end;
  select * into o from uc_tally_out where id=v_tie;
  if k='deposit_back' then
   -- Deposit back ties to a money-out Deposit (General): open = that bank line less money already back.
   if o.id is null or o.undone_at is not null or o.kind<>'general' or o.grp is distinct from 'Deposit' then raise exception 'TIE_NOT_OPEN';end if;
   open_cents:=(select round(abs(b.amount)*100)::bigint from bank_transactions b where b.id=o.line_id)-coalesce((select sum(i.cents) from uc_tally_in i where i.tie_id=o.id and i.undone_at is null),0);
   if line_cents>open_cents then raise exception 'TIE_TOO_SMALL';end if;
  else
  if o.id is null or o.undone_at is not null or o.over_cents=0 or o.over_kind<>(case k when 'passed_on' then 'customer' else 'back' end) then raise exception 'TIE_NOT_OPEN';end if;
  open_cents:=o.over_cents-coalesce((select sum(i.cents) from uc_tally_in i where i.tie_id=o.id and i.undone_at is null),0);
  if line_cents>open_cents then raise exception 'TIE_TOO_SMALL';end if;
  end if;
 end if;
 if k='passed_on' and v_tie is null then raise exception 'INVALID';end if;

 insert into uc_tally_in(line_id,kind,car_id,tie_id,cents,note,why,marked_by)
  values(ln.id,k,v_car,v_tie,line_cents,v_note,v_why,p_actor) returning * into t;
 return jsonb_build_object('answer',uc_tally_in_view(t));
end $$;


select 'deposit back tie' as what, position('o.grp is distinct from ''Deposit''' in pg_get_functiondef('public.uc_tally_in_action_link(text,text,jsonb)'::regprocedure))>0
 and exists(select 1 from pg_constraint where conname='uc_tally_in_tie_check') as ok;

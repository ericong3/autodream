-- Tally, money out (Director): every payment out of the bank, answered one by one.
--   car     = it paid bills of cars (ticked, a part of a bill allowed), a car's purchase
--             price ("buy:<car id>"), and/or bills the app never had (added here as a draft:
--             car, what, amount). Paid too much = "to get back" from the payee.
--   general = not for a car: a group (Rent, Bank charges, …) and a note.
--   wait    = not sure yet (with why).
-- Only the answer is saved: no bill is made or paid, no books entry, the bank line is not
-- changed. The books are rebuilt from these answers later, in one step, with the
-- Director's yes. Nothing is deleted: Undo keeps the old answer as history.
begin;
do $$ begin
 if to_regclass('public.bank_transactions') is null or to_regclass('public.payments') is null or to_regclass('public.cars') is null
  or to_regclass('public.garage_building_staff') is null or to_regprocedure('public.uc_investor_immutable()') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

create table public.uc_tally_out(
 id uuid primary key default gen_random_uuid(),
 line_id text not null references bank_transactions(id),
 kind text not null check (kind in ('car','general','wait')),
 bills jsonb not null default '[]'::jsonb check (jsonb_typeof(bills)='array'),  -- [{id, cents}]
 adds jsonb not null default '[]'::jsonb check (jsonb_typeof(adds)='array'),    -- [{carId, what, cents}]
 over_cents bigint not null default 0 check (over_cents>=0),
 grp text check (grp is null or length(grp) between 1 and 60),
 note text check (note is null or length(note) between 1 and 300),
 why text check (why is null or length(why) between 1 and 300),
 marked_by text not null references garage_building_staff(id),
 marked_at timestamptz not null default now(),
 undone_by text references garage_building_staff(id),
 undone_at timestamptz,
 check ((kind='general')=(grp is not null)),
 check ((kind='wait')=(why is not null)),
 check (kind='car' or (bills='[]'::jsonb and adds='[]'::jsonb and over_cents=0))
);
-- One answer in force per bank line; undone ones stay as history.
create unique index uc_tally_out_one on public.uc_tally_out(line_id) where undone_at is null;
alter table public.uc_tally_out enable row level security;
revoke all on public.uc_tally_out from public,anon,authenticated,service_role;

-- Written once; the only change allowed later is Undo (once).
create function public.uc_tally_out_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare a jsonb:=to_jsonb(new);b jsonb:=to_jsonb(old);r text[]:=array['undone_by','undone_at'];
begin
 if tg_op='UPDATE' and old.undone_at is null and new.undone_at is not null and new.undone_by is not null and (a-r)=(b-r) then return new;end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;
create trigger uc_tally_out_fixed before update or delete on uc_tally_out for each row execute function uc_tally_out_guard();
create trigger uc_tally_out_no_truncate before truncate on uc_tally_out execute function uc_investor_immutable();

create function public.uc_tally_out_view(t uc_tally_out) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('id',t.id,'lineId',t.line_id,'kind',t.kind,'bills',t.bills,'adds',t.adds,'overCents',t.over_cents,
  'group',t.grp,'note',t.note,'why',t.why,'by',(select name from garage_building_staff where id=t.marked_by),'at',t.marked_at) $$;

-- Cents of a bill or a car's purchase price already used by answers in force.
create function public.uc_tally_out_used(p_id text) returns bigint language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(sum((b->>'cents')::bigint),0)::bigint from uc_tally_out t,jsonb_array_elements(t.bills) b where t.undone_at is null and b->>'id'=p_id $$;

create function public.uc_tally_out_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;t uc_tally_out;ln bank_transactions;mid uuid;k text;x jsonb;bid text;c bigint;cap bigint;total bigint:=0;seen text[]:='{}';
 v_bills jsonb:='[]'::jsonb;v_adds jsonb:='[]'::jsonb;v_over bigint:=0;v_grp text;v_note text;v_why text;line_cents bigint;
begin
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both')
   and (actor.role='director' or actor.role='admin' and p_action='out_list'),false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'INVALID';end if;

 if p_action='out_list' then
  if exists(select 1 from jsonb_object_keys(p_data)) then raise exception 'INVALID';end if;
  return jsonb_build_object('answers',coalesce((select jsonb_agg(uc_tally_out_view(a) order by a.marked_at) from uc_tally_out a where a.undone_at is null),'[]'::jsonb));
 end if;

 if p_action='out_undo' then
  if exists(select 1 from jsonb_object_keys(p_data) z where z<>'id') then raise exception 'INVALID';end if;
  mid:=case when coalesce(p_data->>'id','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (p_data->>'id')::uuid end;
  select * into t from uc_tally_out where id=mid for update;
  if t.id is null then raise exception 'NOT_ALLOWED';end if;
  if t.undone_at is not null then return jsonb_build_object('undone',true,'id',t.id);end if;
  update uc_tally_out set undone_by=p_actor,undone_at=now() where id=t.id;
  return jsonb_build_object('undone',true,'id',t.id);
 end if;

 if p_action<>'out_mark' then raise exception 'INVALID';end if;
 if exists(select 1 from jsonb_object_keys(p_data) z where z not in ('lineId','kind','bills','adds','overCents','group','note','why')) then raise exception 'INVALID';end if;
 k:=p_data->>'kind';
 if k is null or k not in ('car','general','wait') then raise exception 'INVALID';end if;
 -- One answer at a time, so a bill is never used twice.
 perform pg_advisory_xact_lock(hashtextextended('tally-out',0));
 select * into ln from bank_transactions where id=p_data->>'lineId';
 if ln.id is null then raise exception 'INVALID';end if;
 if ln.direction is distinct from 'debit' then raise exception 'LINE_NOT_MONEY_OUT';end if;
 if exists(select 1 from uc_tally_out where line_id=ln.id and undone_at is null) then raise exception 'ALREADY_ANSWERED';end if;
 line_cents:=round(abs(ln.amount)*100)::bigint;
 v_note:=nullif(btrim(coalesce(p_data->>'note','')),'');
 if p_data ? 'note' and (jsonb_typeof(p_data->'note')<>'string' or length(p_data->>'note')>300) then raise exception 'INVALID';end if;

 if k='wait' then
  if p_data ?| array['bills','adds','overCents','group','note'] then raise exception 'INVALID';end if;
  v_why:=nullif(btrim(coalesce(p_data->>'why','')),'');
  if v_why is null or length(v_why)>300 or jsonb_typeof(p_data->'why')<>'string' then raise exception 'INVALID';end if;
 elsif k='general' then
  if p_data ?| array['bills','adds','overCents','why'] then raise exception 'INVALID';end if;
  v_grp:=nullif(btrim(coalesce(p_data->>'group','')),'');
  if v_grp is null or length(v_grp)>60 or jsonb_typeof(p_data->'group')<>'string' then raise exception 'INVALID';end if;
 else
  if p_data ?| array['group','why'] then raise exception 'INVALID';end if;
  if jsonb_typeof(coalesce(p_data->'bills','[]'::jsonb))<>'array' or jsonb_typeof(coalesce(p_data->'adds','[]'::jsonb))<>'array'
   or jsonb_array_length(coalesce(p_data->'bills','[]'::jsonb))>40 or jsonb_array_length(coalesce(p_data->'adds','[]'::jsonb))>10 then raise exception 'INVALID';end if;
  if jsonb_array_length(coalesce(p_data->'bills','[]'::jsonb))+jsonb_array_length(coalesce(p_data->'adds','[]'::jsonb))=0 then raise exception 'INVALID';end if;
  for x in select * from jsonb_array_elements(coalesce(p_data->'bills','[]'::jsonb)) loop
   if jsonb_typeof(x)<>'object' or exists(select 1 from jsonb_object_keys(x) z where z not in ('id','cents')) or jsonb_typeof(x->'cents')<>'number' then raise exception 'INVALID';end if;
   bid:=x->>'id';c:=(x->>'cents')::numeric;
   if bid is null or bid !~ '^[A-Za-z0-9_.:-]{1,180}$' or c<=0 or (x->>'cents')::numeric<>c or bid=any(seen) then raise exception 'INVALID';end if;
   seen:=seen||bid;
   if bid like 'buy:%' then
    select round(coalesce(purchase_price,0)*100)::bigint into cap from cars where cars.id=substr(bid,5);
    if cap is null then raise exception 'BILL_NOT_FOUND';end if;
   else
    select round(abs(coalesce(amount,0))*100)::bigint into cap from payments where payments.id=x->>'id';
    if cap is null then raise exception 'BILL_NOT_FOUND';end if;
   end if;
   if uc_tally_out_used(bid)+c>cap then raise exception 'BILL_ALREADY_USED';end if;
   v_bills:=v_bills||jsonb_build_array(jsonb_build_object('id',bid,'cents',c));total:=total+c;
  end loop;
  for x in select * from jsonb_array_elements(coalesce(p_data->'adds','[]'::jsonb)) loop
   if jsonb_typeof(x)<>'object' or exists(select 1 from jsonb_object_keys(x) z where z not in ('carId','what','cents')) or jsonb_typeof(x->'cents')<>'number'
    or jsonb_typeof(x->'what')<>'string' or jsonb_typeof(x->'carId')<>'string' then raise exception 'INVALID';end if;
   c:=(x->>'cents')::numeric;
   if c<=0 or (x->>'cents')::numeric<>c or length(btrim(x->>'what')) not between 1 and 60 then raise exception 'INVALID';end if;
   if not exists(select 1 from cars where cars.id=x->>'carId') then raise exception 'BILL_NOT_FOUND';end if;
   v_adds:=v_adds||jsonb_build_array(jsonb_build_object('carId',x->>'carId','what',btrim(x->>'what'),'cents',c));total:=total+c;
  end loop;
  if p_data ? 'overCents' then
   if jsonb_typeof(p_data->'overCents')<>'number' or (p_data->>'overCents')::numeric<>round((p_data->>'overCents')::numeric) or (p_data->>'overCents')::numeric<=0 then raise exception 'INVALID';end if;
   v_over:=(p_data->>'overCents')::bigint;
  end if;
  if total+v_over<>line_cents then raise exception 'DOES_NOT_ADD_UP';end if;
 end if;

 insert into uc_tally_out(line_id,kind,bills,adds,over_cents,grp,note,why,marked_by)
  values(ln.id,k,v_bills,v_adds,v_over,v_grp,v_note,v_why,p_actor) returning * into t;
 return jsonb_build_object('answer',uc_tally_out_view(t));
end $$;

revoke all on function public.uc_tally_out_action(text,text,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.uc_tally_out_view(uc_tally_out) from public,anon,authenticated,service_role;
revoke all on function public.uc_tally_out_used(text) from public,anon,authenticated,service_role;
revoke all on function public.uc_tally_out_guard() from public,anon,authenticated,service_role;
grant execute on function public.uc_tally_out_action(text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;

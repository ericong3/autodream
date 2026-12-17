-- Tally money out: a bank line can be linked to a cost already on the car that has no bill
-- ("cost:<cost id>", e.g. KM Transport 318 on QS5092N) or a finished repair with no bill
-- ("rep:<repair id>"). Same checks as bills: never used for more than its amount.
-- Also: pick the shop of a car cost later (only the shop changes).
begin;

create or replace function public.uc_tally_out_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;t uc_tally_out;ln bank_transactions;mid uuid;k text;x jsonb;bid text;c bigint;cap bigint;total bigint:=0;seen text[]:='{}';
 v_bills jsonb:='[]'::jsonb;v_adds jsonb:='[]'::jsonb;v_over bigint:=0;v_okind text:='back';v_grp text;v_note text;v_why text;line_cents bigint;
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
  -- Money in tied to this answer must be undone first, so nothing is left half done.
  if exists(select 1 from uc_tally_in i where i.tie_id=t.id and i.undone_at is null) then raise exception 'HAS_MONEY_IN';end if;
  update uc_tally_out set undone_by=p_actor,undone_at=now() where id=t.id;
  return jsonb_build_object('undone',true,'id',t.id);
 end if;

 if p_action<>'out_mark' then raise exception 'INVALID';end if;
 if exists(select 1 from jsonb_object_keys(p_data) z where z not in ('lineId','kind','bills','adds','overCents','overKind','group','note','why')) then raise exception 'INVALID';end if;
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
  if p_data ?| array['bills','adds','overCents','overKind','group','note'] then raise exception 'INVALID';end if;
  v_why:=nullif(btrim(coalesce(p_data->>'why','')),'');
  if v_why is null or length(v_why)>300 or jsonb_typeof(p_data->'why')<>'string' then raise exception 'INVALID';end if;
 elsif k='general' then
  if p_data ?| array['bills','adds','overCents','overKind','why'] then raise exception 'INVALID';end if;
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
   elsif bid like 'cost:%' then
    -- A cost on the car with no bill (e.g. "No one to pay").
    select round(abs((m->>'amount')::numeric)*100)::bigint into cap from cars,jsonb_array_elements(coalesce(nullif(cars.misc_costs,'null'::jsonb),'[]'::jsonb)) m
     where m->>'id'=substr(bid,6) and jsonb_typeof(m->'amount')='number' limit 1;
    if cap is null then raise exception 'BILL_NOT_FOUND';end if;
   elsif bid like 'rep:%' then
    -- A finished repair with no bill.
    select round(abs(coalesce(actual_cost,total_cost,0))*100)::bigint into cap from repairs where repairs.id=substr(bid,5) and status='done';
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
  if p_data ? 'overKind' then
   if v_over=0 or jsonb_typeof(p_data->'overKind')<>'string' or p_data->>'overKind' not in ('back','customer') then raise exception 'INVALID';end if;
   v_okind:=p_data->>'overKind';
  end if;
  if total+v_over<>line_cents then raise exception 'DOES_NOT_ADD_UP';end if;
 end if;

 insert into uc_tally_out(line_id,kind,bills,adds,over_cents,over_kind,grp,note,why,marked_by)
  values(ln.id,k,v_bills,v_adds,v_over,v_okind,v_grp,v_note,v_why,p_actor) returning * into t;
 return jsonb_build_object('answer',uc_tally_out_view(t));
end $$;

create or replace function public.uc_car_misc_cost_set_merchant(p_car_id text, p_misc_id text, p_merchant text) returns jsonb
language plpgsql security invoker set search_path = public, pg_temp as $$
declare v jsonb; m text := nullif(btrim(coalesce(p_merchant,'')),'');
begin
  if m is not null and length(m) > 200 then raise exception 'INVALID_COST'; end if;
  if not exists (select 1 from cars c, jsonb_array_elements(coalesce(nullif(c.misc_costs,'null'::jsonb),'[]'::jsonb)) e where c.id = p_car_id and e->>'id' = p_misc_id) then
    raise exception 'COST_NOT_FOUND';
  end if;
  update cars c
     set misc_costs = (select jsonb_agg(case when e->>'id' = p_misc_id then (case when m is null then e - 'merchant' else e || jsonb_build_object('merchant', m) end) else e end order by o)
                         from jsonb_array_elements(coalesce(nullif(c.misc_costs,'null'::jsonb),'[]'::jsonb)) with ordinality t(e, o))
   where c.id = p_car_id
  returning c.misc_costs into v;
  return v;
end $$;

revoke all on function public.uc_tally_out_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.uc_tally_out_action(text,text,jsonb) to service_role;
revoke all on function public.uc_car_misc_cost_set_merchant(text,text,text) from public;
grant execute on function public.uc_car_misc_cost_set_merchant(text,text,text) to anon, authenticated;
notify pgrst, 'reload schema';
commit;

-- Check: both lines should say true.
select 'cost: accepted' as what, pg_get_functiondef('public.uc_tally_out_action(text,text,jsonb)'::regprocedure) like '%cost:%' as ok
union all select 'set shop', exists(select 1 from pg_proc where proname='uc_car_misc_cost_set_merchant');

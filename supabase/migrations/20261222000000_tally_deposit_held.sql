-- Money in › Deposit held (money that came in and goes back out later, e.g. a deposit or a wrong transfer to us).
-- Money out › General › Deposit given back ties to it: owes 0 when all given back. Undo of the money out unties;
-- the money in cannot be undone while money out is tied to it. Wraps the live functions (no old copies).

-- 1. New money-in kind 'held'.
do $$ declare c text;src text;patched text;
begin
 for c in select conname from pg_constraint where conrelid='public.uc_tally_in'::regclass and contype='c' and pg_get_constraintdef(oid) like '%deposit_back%' and pg_get_constraintdef(oid) like '%capital%' loop
  execute format('alter table public.uc_tally_in drop constraint %I',c);
 end loop;
 src:=pg_get_functiondef('public.uc_tally_in_action_link(text,text,jsonb)'::regprocedure);
 patched:=replace(src,'''capital'',''investor'',''other'',''wait'')','''capital'',''held'',''investor'',''other'',''wait'')');
 if patched=src then raise exception 'PATCH_NOT_APPLIED';end if;
 execute patched;
end $$;
alter table public.uc_tally_in add constraint uc_tally_in_kind_check check (kind in ('customer_car','passed_on','loan_payout','dealer_paid','refund','garage','deposit_back','director_in','capital','held','investor','other','wait'));

-- 2. The ties.
create table public.uc_tally_held_ties(
 id uuid primary key default gen_random_uuid(),
 out_id uuid not null references uc_tally_out(id),
 in_id uuid not null references uc_tally_in(id),
 cents bigint not null check (cents>0),
 created_by text not null references garage_building_staff(id),
 created_at timestamptz not null default now(),
 undone_by text references garage_building_staff(id),
 undone_at timestamptz
);
create unique index uc_tally_held_ties_out on public.uc_tally_held_ties(out_id) where undone_at is null;
alter table public.uc_tally_held_ties enable row level security;
revoke all on public.uc_tally_held_ties from public,anon,authenticated;

-- 3. Money out: tie on save, untie on Undo, list the ties.
alter function public.uc_tally_out_action(text,text,jsonb) rename to uc_tally_out_action_held;
create function public.uc_tally_out_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare res jsonb;v_in uuid;i uc_tally_in;line_cents bigint;open_cents bigint;
begin
 if p_action='out_list' then
  res:=uc_tally_out_action_held(p_actor,p_action,p_data);
  return res||jsonb_build_object('heldTies',coalesce((select jsonb_agg(jsonb_build_object('outId',x.out_id,'inId',x.in_id,'cents',x.cents)) from uc_tally_held_ties x where x.undone_at is null),'[]'::jsonb));
 end if;
 if p_action='out_mark' and jsonb_typeof(p_data)='object' and p_data ? 'tieInId' then
  if p_data->>'kind' is distinct from 'general' or p_data->>'group' is distinct from 'Deposit given back' then raise exception 'INVALID';end if;
  v_in:=case when coalesce(p_data->>'tieInId','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (p_data->>'tieInId')::uuid end;
  perform pg_advisory_xact_lock(hashtextextended('tally-out',0));
  select * into i from uc_tally_in where id=v_in for update;
  if i.id is null or i.undone_at is not null or i.kind<>'held' then raise exception 'TIE_NOT_OPEN';end if;
  select round(abs(b.amount)*100)::bigint into line_cents from bank_transactions b where b.id=p_data->>'lineId';
  open_cents:=i.cents-coalesce((select sum(x.cents) from uc_tally_held_ties x where x.in_id=i.id and x.undone_at is null),0);
  if line_cents is null or line_cents>open_cents then raise exception 'TIE_TOO_SMALL';end if;
  res:=uc_tally_out_action_held(p_actor,p_action,p_data-'tieInId');
  insert into uc_tally_held_ties(out_id,in_id,cents,created_by) values((res->'answer'->>'id')::uuid,i.id,line_cents,p_actor);
  return res;
 end if;
 res:=uc_tally_out_action_held(p_actor,p_action,p_data);
 if p_action='out_undo' then
  update uc_tally_held_ties set undone_by=p_actor,undone_at=now() where out_id=(p_data->>'id')::uuid and undone_at is null;
 end if;
 return res;
end $$;

-- 4. Money in: no Undo while money out is tied to it.
alter function public.uc_tally_in_action(text,text,jsonb) rename to uc_tally_in_action_held;
create function public.uc_tally_in_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if p_action='oin_undo' and jsonb_typeof(p_data)='object' and exists(select 1 from uc_tally_held_ties x where x.undone_at is null
   and x.in_id::text=p_data->>'id') then raise exception 'HAS_MONEY_OUT';end if;
 return uc_tally_in_action_held(p_actor,p_action,p_data);
end $$;

revoke all on function public.uc_tally_out_action(text,text,jsonb),public.uc_tally_out_action_held(text,text,jsonb),
 public.uc_tally_in_action(text,text,jsonb),public.uc_tally_in_action_held(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.uc_tally_out_action(text,text,jsonb),public.uc_tally_in_action(text,text,jsonb) to service_role;

select 'deposit held' as what,
 position('''held''' in pg_get_functiondef('public.uc_tally_in_action_link(text,text,jsonb)'::regprocedure))>0
 and to_regprocedure('public.uc_tally_out_action_held(text,text,jsonb)') is not null
 and to_regprocedure('public.uc_tally_in_action_held(text,text,jsonb)') is not null as ok;

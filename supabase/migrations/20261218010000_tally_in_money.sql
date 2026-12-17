-- Tally money in (Other) = received on the car. For Customer · car, Loan payout and Dealer paid us
-- with a car, the bank line is tied to the car's "Money received", in the same save:
--  * Link: money already on the car (e.g. Disbursed pressed before), same amount, not yet tied
--    to another bank line. Nothing new is made, so it is never counted twice.
--  * Add: recorded on the car as Money received on the bank date, the same as Mark received on
--    the car page (books entry from the bank start; before it, no bank movement).
-- Undo in Tally: a link is only untied; money Tally added is taken off the car with the car
-- page's own Undo (books entry cancelled, bank movement removed).
begin;

create table public.uc_tally_in_money(
 id uuid primary key default gen_random_uuid(),
 answer_id uuid not null unique references uc_tally_in(id),
 money_id uuid not null,                 -- no link: Undo removes money Tally added
 made boolean not null,
 created_by text not null references garage_building_staff(id),
 created_at timestamptz not null default now(),
 undone_by text references garage_building_staff(id),
 undone_at timestamptz
);
create unique index uc_tally_in_money_one on public.uc_tally_in_money(money_id) where undone_at is null;
alter table public.uc_tally_in_money enable row level security;
revoke all on public.uc_tally_in_money from public,anon,authenticated,service_role;
create function public.uc_tally_in_money_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare a jsonb:=to_jsonb(new);b jsonb:=to_jsonb(old);r text[]:=array['undone_by','undone_at'];
begin
 if tg_op='UPDATE' and old.undone_at is null and new.undone_at is not null and new.undone_by is not null and (a-r)=(b-r) then return new;end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;
create trigger uc_tally_in_money_fixed before update or delete on uc_tally_in_money for each row execute function uc_tally_in_money_guard();
create trigger uc_tally_in_money_no_truncate before truncate on uc_tally_in_money execute function uc_investor_immutable();

-- Answers show the money they are tied to.
create or replace function public.uc_tally_in_view(t uc_tally_in) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('id',t.id,'lineId',t.line_id,'kind',t.kind,'carId',t.car_id,'tieId',t.tie_id,'cents',t.cents,'note',t.note,'why',t.why,
  'by',(select name from garage_building_staff where id=t.marked_by),'at',t.marked_at,
  'moneyId',(select x.money_id from uc_tally_in_money x where x.answer_id=t.id and x.undone_at is null),
  'moneyMade',(select x.made from uc_tally_in_money x where x.answer_id=t.id and x.undone_at is null)) $$;

alter function public.uc_tally_in_action(text,text,jsonb) rename to uc_tally_in_action_link;
create function public.uc_tally_in_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare res jsonb;m jsonb;t uc_tally_in;ln bank_transactions;r uc_money_received;x uc_tally_in_money;nb int;b uc_investor_banks;mid uuid;saved jsonb;
begin
 if p_action='oin_mark' and jsonb_typeof(p_data)='object' and p_data ? 'money' then
  m:=p_data->'money';
  if jsonb_typeof(m) is distinct from 'object' or (select count(*) from jsonb_object_keys(m))<>1 or not (m ? 'link' or m->'add'='true'::jsonb) then raise exception 'INVALID';end if;
  res:=uc_tally_in_action_link(p_actor,p_action,p_data-'money');
  select * into t from uc_tally_in where id=(res->'answer'->>'id')::uuid;
  if t.car_id is null or t.kind not in ('customer_car','loan_payout','dealer_paid') then raise exception 'INVALID';end if;
  select * into ln from bank_transactions where id=t.line_id;
  if m ? 'link' then
   mid:=case when coalesce(m->>'link','')~'^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' then (m->>'link')::uuid end;
   select * into r from uc_money_received where id=mid for update;
   if r.id is null or r.car_id<>t.car_id or r.amount_cents<>t.cents then raise exception 'MONEY_NOT_ON_CAR';end if;
   if exists(select 1 from uc_tally_in_money where money_id=r.id and undone_at is null) then raise exception 'MONEY_ALREADY_LINKED';end if;
   insert into uc_tally_in_money(answer_id,money_id,made,created_by) values(t.id,r.id,false,p_actor);
  else
   select count(*) into nb from uc_investor_banks;
   if nb<>1 then raise exception 'TALLY_BANK_UNCLEAR';end if;
   select * into b from uc_investor_banks limit 1;
   saved:=uc_money_received_action(p_actor,'record',jsonb_build_object('carId',t.car_id,'amountCents',t.cents,'receivedOn',ln.txn_date::text,
     'bankAccountId',b.id::text,'bankReference',left('TALLY '||ln.id,200),'note',left(coalesce(t.note,'Tally · bank line '||to_char(ln.txn_date,'DD Mon YYYY')),500),
     'requestId','tally_in_'||replace(t.id::text,'-','')));
   insert into uc_tally_in_money(answer_id,money_id,made,created_by) values(t.id,(saved->'entry'->>'id')::uuid,true,p_actor);
  end if;
  return jsonb_build_object('answer',uc_tally_in_view(t));
 end if;
 res:=uc_tally_in_action_link(p_actor,p_action,p_data);
 if p_action='oin_undo' then
  select * into x from uc_tally_in_money where answer_id=(res->>'id')::uuid and undone_at is null for update;
  if x.id is not null then
   if x.made and exists(select 1 from uc_money_received where id=x.money_id) then
    perform uc_money_received_action(p_actor,'undo',jsonb_build_object('id',x.money_id::text,'reason','Tally answer undone'));
   end if;
   update uc_tally_in_money set undone_by=p_actor,undone_at=now() where id=x.id;
  end if;
 end if;
 return res;
end $$;

revoke all on function public.uc_tally_in_action_link(text,text,jsonb),public.uc_tally_in_action(text,text,jsonb),public.uc_tally_in_money_guard() from public,anon,authenticated,service_role;
grant execute on function public.uc_tally_in_action(text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;

-- Check: should say true.
select 'tally money in' as what, to_regclass('public.uc_tally_in_money') is not null and exists(select 1 from pg_proc where proname='uc_tally_in_action_link') as ok;

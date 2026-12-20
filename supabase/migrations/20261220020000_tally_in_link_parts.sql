-- Tally money in: one payment on the car can take several bank lines (a loan paid in parts),
-- until the bank lines add up to the payment. The first bank line may be any amount.
drop index if exists public.uc_tally_in_money_one;
create index if not exists uc_tally_in_money_money on public.uc_tally_in_money(money_id) where undone_at is null;
create or replace function public.uc_tally_in_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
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
   if r.id is null or r.car_id<>t.car_id then raise exception 'MONEY_NOT_ON_CAR';end if;
   if exists(select 1 from uc_tally_in_money where money_id=r.id and undone_at is null and made) or exists(select 1 from uc_tally_in_money where money_id=r.id and undone_at is null)
      and (select coalesce(sum(a.cents),0) from uc_tally_in_money q join uc_tally_in a on a.id=q.answer_id where q.money_id=r.id and q.undone_at is null)+t.cents>r.amount_cents
   then raise exception 'MONEY_ALREADY_LINKED';end if;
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

select 'tally link parts' as what, not exists(select 1 from pg_indexes where indexname='uc_tally_in_money_one') and position('sum(a.cents)' in pg_get_functiondef('public.uc_tally_in_action(text,text,jsonb)'::regprocedure))>0 as ok;

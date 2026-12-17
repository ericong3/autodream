-- Tally money out: "Refund to customer" for a car that owes the customer money back but has no
-- refund bill yet (no bank details were ever filled in). Ticking it ("refund:<car id>") makes the
-- refund on the car and pays it on the bank date in the same save (books: customer refunds / bank).
-- The bank line is the proof, so no bank details are needed.
-- Undo: the payment is taken back and the refund stays on the car as "to pay" (as before).
begin;

alter function public.uc_tally_out_action(text,text,jsonb) rename to uc_tally_out_action_pay;
create function public.uc_tally_out_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare x jsonb;bills jsonb:='[]'::jsonb;cid text;c bigint;pid text;buyer customers;made text[]:='{}';n int:=0;
begin
 if p_action='out_mark' and jsonb_typeof(p_data)='object' and jsonb_typeof(p_data->'bills')='array'
    and exists(select 1 from jsonb_array_elements(p_data->'bills') b where b->>'id' like 'refund:%') then
  if not exists(select 1 from garage_building_staff where id=p_actor and role='director' and enabled and registration_status='active') then raise exception 'NOT_ALLOWED';end if;
  for x in select * from jsonb_array_elements(p_data->'bills') loop
   if jsonb_typeof(x)='object' and x->>'id' like 'refund:%' then
    n:=n+1;
    if n>1 or jsonb_typeof(x->'cents')<>'number' then raise exception 'INVALID';end if;
    cid:=substr(x->>'id',8);c:=(x->>'cents')::numeric;
    if c<=0 or (x->>'cents')::numeric<>c then raise exception 'INVALID';end if;
    if not exists(select 1 from cars where id=cid) then raise exception 'BILL_NOT_FOUND';end if;
    if exists(select 1 from uc_investor_cars where car_id=cid) or exists(select 1 from cars where id=cid and (investor_id is not null or coalesce(to_jsonb(cars)->>'investor_tagged','false')='true')) then raise exception 'TALLY_INVESTOR_CAR';end if;
    -- One refund per car: if one is already there, tick that one.
    if exists(select 1 from payments where car_id=cid and type='customer_refund') then raise exception 'REFUND_EXISTS';end if;
    select * into buyer from customers where interested_car_id=cid and not coalesce(is_trashed,false)
     order by coalesce(delivered,false) desc,(loan_work_order is not null or cash_work_order is not null) desc,created_at desc limit 1;
    if buyer.id is null then raise exception 'REFUND_NO_BUYER';end if;
    pid:='tally-refund-'||replace(gen_random_uuid()::text,'-','');
    insert into payments(id,type,status,amount,car_id,recipient_type,recipient_id,recipient_name,description,created_at)
     values(pid,'customer_refund','pending',c::numeric/100,cid,'customer',buyer.id,buyer.name,'Refund to '||buyer.name,now());
    made:=made||pid;
    x:=jsonb_build_object('id',pid,'cents',c);
   end if;
   bills:=bills||jsonb_build_array(x);
  end loop;
  return uc_tally_out_action_pay(p_actor,p_action,jsonb_set(p_data,'{bills}',bills));
 end if;
 return uc_tally_out_action_pay(p_actor,p_action,p_data);
end $$;

revoke all on function public.uc_tally_out_action_pay(text,text,jsonb),public.uc_tally_out_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.uc_tally_out_action(text,text,jsonb) to service_role;
notify pgrst, 'reload schema';
commit;

-- Check: should say true.
select 'tally refund' as what, exists(select 1 from pg_proc where proname='uc_tally_out_action_pay') as ok;

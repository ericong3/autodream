-- Save deal also sets the car's "Bought for" (purchase price), so the car page
-- and the dealer step show the same numbers:
--  * Take back: purchase price = the take back amount (same rule as Edit car);
--  * Profit sharing: purchase price = the price saved when the deal opened.
-- The deal math itself uses the amounts saved on the deal, not this field.
begin;
do $$ begin
 if to_regprocedure('public.uc_consignment_finance_before_undo(text,text,jsonb)') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;
alter function uc_consignment_finance(text,text,jsonb) rename to uc_consignment_finance_before_price;
create function public.uc_consignment_finance(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare r jsonb;k uc_consignment_cases;cid text;old_ctx text;
begin
 r:=uc_consignment_finance_before_price(p_actor,p_action,p_data);
 if p_action<>'set_terms' then return r;end if;
 cid:=p_data->>'carId';select * into k from uc_consignment_cases where car_id=cid;
 if k.car_id is null or k.approved_at is not null then return r;end if;
 old_ctx:=current_setting('autodream.consignment_write',true);perform set_config('autodream.consignment_write',txid_current()::text||':'||cid,true);
 update cars set purchase_price=case when k.terms='fixed_amount' then k.fixed_cents else k.capital_cents end::numeric/100 where id=cid
  and purchase_price is distinct from case when k.terms='fixed_amount' then k.fixed_cents else k.capital_cents end::numeric/100;
 perform set_config('autodream.consignment_write',coalesce(old_ctx,''),true);
 return uc_consignment_view(cid)||jsonb_build_object('car',(select to_jsonb(v) from cars v where id=cid),'journals','[]'::jsonb);
end $$;
revoke all on function uc_consignment_finance_before_price(text,text,jsonb),uc_consignment_finance(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_consignment_finance(text,text,jsonb) to service_role;
commit;

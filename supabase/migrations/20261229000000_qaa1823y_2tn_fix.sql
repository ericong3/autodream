-- QAA1823Y (Eric yes, 29 Dec): bought for 23,000.30 = Ambank settlement 6,986.65 (14 Jul) + Ting 16,013.65 (15 Aug).
-- 1. Car bought price 23,000.00 -> 23,000.30 (30 sen over-transfer kept in the price).
-- 2. 2TN bill 23,000 "paid by hand 22 Sep" (no bank slip, no Tally) -> 16,013.65, not paid yet:
--    the 15 Aug bank line pays it in Tally (on its bank date).
-- 3. Tally may link a 2TN payout bill on a car with NO consignment deal (not one kept as investment).
-- Stops with an error, changing nothing, if anything is not as checked on 28 Dec.
begin;
do $$
declare c cars; p payments; src text; patched text;
begin
 select * into c from cars where id='1782985939948-rzn90s330' for update;
 if c.id is null or upper(replace(c.car_plate,' ',''))<>'QAA1823Y' or c.purchase_price<>23000 then raise exception 'CAR_NOT_AS_CHECKED';end if;
 select * into p from payments where id='1787899937858-46174w5on' for update;
 if p.id is null or p.car_id<>c.id or p.type<>'consignment_payout' or p.amount<>23000 or p.status<>'transferred' then raise exception 'BILL_NOT_AS_CHECKED';end if;
 -- Nothing real behind the "paid": no bank slip, Tally answer, investment or books entry.
 if exists(select 1 from uc_company_bank_allocations where payment_id=p.id)
  or exists(select 1 from uc_tally_out_pays where payment_id=p.id and undone_at is null)
  or exists(select 1 from uc_dealer_conversion_allocations where payment_id=p.id)
  or exists(select 1 from uc_dealer_legacy_payouts where payment_id=p.id)
  or exists(select 1 from journal_entries j where j.source_id=p.id and not coalesce(j.voided,false)) then raise exception 'BILL_HAS_MONEY_LINKED';end if;
 if exists(select 1 from uc_consignment_cases where car_id=c.id) then raise exception 'CAR_HAS_DEAL';end if;

 update cars set purchase_price=23000.30 where id=c.id;
 perform set_config('autodream.company_bank_payment',txid_current()::text||':'||p.id,true);
 update payments set amount=16013.65,status='pending',transferred_at=null,
  notes=trim(both ' ' from coalesce(notes,'')||' · 29 Dec: was 23,000 marked paid by hand 22 Sep; real = 16,013.65 to Ting 15 Aug (+ settlement 6,986.65 to Ambank)')
  where id=p.id;
 perform set_config('autodream.company_bank_payment','',true);

 -- 3. Tally: 2TN payouts on cars with no consignment deal can be linked (not ones kept as investment).
 src:=pg_get_functiondef('public.uc_tally_out_pay(uuid,text)'::regprocedure);
 patched:=replace(src,
  $a$(pay.type='consignment_payout' or exists(select 1 from uc_consignment_cases k where k.car_id=pay.car_id))$a$,
  $b$(exists(select 1 from uc_consignment_cases k where k.car_id=pay.car_id) or (pay.type='consignment_payout' and exists(select 1 from uc_dealer_conversion_allocations v where v.payment_id=pay.id)))$b$);
 if patched=src then raise exception 'PATCH_NOT_APPLIED';end if;
 execute patched;
end $$;
commit;

-- Check: should say true.
select 'qaa1823y 2tn' as what,
 (select purchase_price=23000.30 from cars where id='1782985939948-rzn90s330')
 and (select amount=16013.65 and status='pending' from payments where id='1787899937858-46174w5on')
 and position('uc_dealer_conversion_allocations v where v.payment_id=pay.id' in pg_get_functiondef('public.uc_tally_out_pay(uuid,text)'::regprocedure))>0 as ok;

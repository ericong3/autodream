-- Tally (and car page › Pay › From bank statement) may pay a loan settlement on a consignment car
-- that has NO consignment deal in the books (e.g. Ting's 2TN cars, run through Dealer accounts).
-- Before: such a settlement could never be paid (it needed a deal that does not exist).
-- Still blocked: a settlement on a car WITH a consignment deal that is not linked to it,
-- and every consignment payout (paid through Dealer accounts).
-- Patches the LIVE uc_tally_out_pay; nothing else changes.
begin;
do $$
declare src text; patched text;
begin
 src:=pg_get_functiondef('public.uc_tally_out_pay(uuid,text)'::regprocedure);
 patched:=replace(src,
  $a$and not uc_consignment_payment_allowed(pay.id) then raise exception 'PAYMENT_WORKFLOW_REQUIRED';end if;$a$,
  $b$and not uc_consignment_payment_allowed(pay.id) and (pay.type='consignment_payout' or exists(select 1 from uc_consignment_cases k where k.car_id=pay.car_id)) then raise exception 'PAYMENT_WORKFLOW_REQUIRED';end if;$b$);
 if patched=src then raise exception 'PATCH_NOT_APPLIED';end if;
 execute patched;
end $$;
commit;

-- Check: should say true.
select 'settlement no deal' as what,
 position('uc_consignment_cases k where k.car_id=pay.car_id' in pg_get_functiondef('public.uc_tally_out_pay(uuid,text)'::regprocedure))>0 as ok;

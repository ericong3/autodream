-- QAA3611R: set Bought for to the saved take back, and delete the old unpaid "Dealer payout RM 24,044.78" bill (approved by the user 2026-12-09).
-- Stops with an error and changes nothing unless exactly one such bill exists,
-- it is unpaid with no money on it, and the dealer deal is not approved.
do $$
declare cid text:='1785125634276-pdfy8xhxh';pid text;n integer;k uc_consignment_cases;
begin
 select * into k from uc_consignment_cases where car_id=cid;
 if k.car_id is null then raise exception 'DEAL_NOT_FOUND';end if;
 if k.approved_at is not null then raise exception 'DEAL_ALREADY_APPROVED';end if;
 select count(*),min(id) into n,pid from payments where car_id=cid and type='consignment_payout';
 if n<>1 then raise exception 'EXPECTED_ONE_DEALER_PAYOUT_FOUND_%',n;end if;
 if (select status from payments where id=pid)<>'pending' or uc_company_paid_cents(pid)<>0 then raise exception 'PAYOUT_HAS_MONEY';end if;
 if round((select amount from payments where id=pid)*100)<>2404478 then raise exception 'PAYOUT_AMOUNT_NOT_24044_78';end if;
 if exists(select 1 from uc_consignment_bill_sources where payment_id=pid) then raise exception 'PAYOUT_LINKED_TO_BOOKS';end if;
 perform set_config('autodream.consignment_write',txid_current()::text||':'||cid,true);
 delete from payments where id=pid;
 -- Bought for = the take back already saved (RM 21,000), so the car page matches the deal.
 update cars set purchase_price=k.fixed_cents::numeric/100 where id=cid and k.terms='fixed_amount' and purchase_price is distinct from k.fixed_cents::numeric/100;
 perform set_config('autodream.consignment_write','',true);
 raise notice 'Deleted old dealer payout %',pid;
end $$;

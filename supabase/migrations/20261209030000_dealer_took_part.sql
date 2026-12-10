-- Dealer took PART of the bank loan; the rest came to us.
-- Example: AmBank loan 87,000. The dealer took 80,000 straight from the panel,
-- the bank kept 500 as charges, and 6,500 came into our account.
--
-- "Dealer took" (20261204000200) now also takes usCents, the part that came to us:
--   loan = charges + dealer took + came to us
--  * the dealer part and the charges are recorded as before (no bank lines);
--  * the loan line stays open for the part that came to us. That money is
--    recorded like any money received and matched on Bank check;
--  * the car is "Disbursed" only when nothing comes to us; otherwise "Processing"
--    until our part is recorded.
-- Books for the dealer record (no bank lines):
--   Dr acct-consign-clearing (dealer took) / Cr acct-ar (loan line - charges - came to us)
--   Cr acct-customer-refunds (loan above the line), as before.
-- Rows saved before this keep us_cents = 0, so nothing already saved changes.

begin;
do $$ begin
 if to_regclass('public.uc_consignment_dealer_loans') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

alter table uc_consignment_dealer_loans add column us_cents bigint not null default 0 check(us_cents>=0);
do $$ declare c text;n int:=0;begin
 for c in select conname from pg_constraint where conrelid='public.uc_consignment_dealer_loans'::regclass and contype='c'
  and pg_get_constraintdef(oid) like '%charge_cents + dealer_cents%' loop
  execute format('alter table public.uc_consignment_dealer_loans drop constraint %I',c);n:=n+1;
 end loop;
 if n<>1 then raise exception 'PATCH_NOT_APPLIED';end if;
end $$;
alter table uc_consignment_dealer_loans add constraint uc_consignment_dealer_loans_split
 check(loan_cents=charge_cents+dealer_cents+us_cents and loan_cents=line_cents+refund_cents and charge_cents+us_cents<=line_cents);

-- Replaces text inside an existing function; stops if the text is not there exactly once.
create function pg_temp.patch(needle text,pairs text[]) returns void language plpgsql as $$
declare f regprocedure;k int;src text;i int:=1;begin
 select count(*) into k from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and position(needle in p.prosrc)>0;
 if k<>1 then raise exception 'PATCH_TARGET_% %',k,needle;end if;
 select p.oid::regprocedure into f from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname='public' and position(needle in p.prosrc)>0;
 src:=pg_get_functiondef(f);
 while i<array_length(pairs,1) loop
  if (length(src)-length(replace(src,pairs[i],'')))/length(pairs[i])<>1 then raise exception 'PATCH_NOT_APPLIED %',pairs[i];end if;
  src:=replace(src,pairs[i],pairs[i+1]);i:=i+2;
 end loop;
 execute src;
end $$;

-- Paid on the loan line: only the part the dealer took and the charges, not the part that came to us.
select pg_temp.patch('then d.line_cents else d.charge_cents end',array[
 'then d.line_cents else d.charge_cents end','then d.line_cents-d.us_cents else d.charge_cents end']);

-- The deal view shows it.
select pg_temp.patch('''refundCents'',d.refund_cents,',array[
 '''refundCents'',d.refund_cents,','''refundCents'',d.refund_cents,''usCents'',d.us_cents,']);

-- The action.
select pg_temp.patch('refund:=loan_cents-line;dealer:=loan_cents-charge;rest:=line-charge;',array[
 'rest bigint;n int;','rest bigint;us bigint;n int;',
 '''chargeLabel'',''takenOn'',''requestId'')','''chargeLabel'',''takenOn'',''requestId'',''usCents'')',
 'day:=(p_data->>''takenOn'')::date;',
 'if p_data?''usCents'' and (jsonb_typeof(p_data->''usCents'') is distinct from ''number'' or coalesce(p_data->>''usCents'','''')!~''^(0|[1-9][0-9]{0,11})$'') then raise exception ''INVALID'';end if;
 us:=coalesce((p_data->>''usCents'')::bigint,0);day:=(p_data->>''takenOn'')::date;',
 'refund:=loan_cents-line;dealer:=loan_cents-charge;rest:=line-charge;','refund:=loan_cents-line;dealer:=loan_cents-charge-us;rest:=line-charge-us;',
 'charge_cents,dealer_cents,refund_cents,charge_payment_id','charge_cents,dealer_cents,us_cents,refund_cents,charge_payment_id',
 'values(cid,loan.id,loan_cents,line,charge,dealer,refund,charge_id,','values(cid,loan.id,loan_cents,line,charge,dealer,us,refund,charge_id,',
 'transferred_by=p_actor where id=loan.id;','transferred_by=p_actor where id=loan.id and us=0;',
 'update cars set money_received=true,disbursement_status=''disbursed'',',
 'update cars set money_received=(us=0),disbursement_status=case when us=0 then ''disbursed'' else ''processing'' end,']);

-- The payments view calls these as service_role (kept after the in-place replace).
grant execute on function uc_company_paid_cents(text),uc_commission_cents(jsonb) to service_role;
notify pgrst,'reload schema';
commit;

-- Fix: the Tally Pay SQL (20261218000000) rewrote the "bill paid" check from an old copy and lost two rules.
-- Put them back, keeping the Tally Pay rule:
--  1. Costs taken off the loan (Loan money received › what the bank took off) save without an invoice/slip
--     (their proof is the money record) — rule from 20261121000200.
--  2. A missing invoice never stops a bill being paid; it shows in Paperwork to upload later — rule from 20261120001300.
do $$ declare src text;patched text;
begin
 src:=pg_get_functiondef('public.uc_company_payment_evidence()'::regprocedure);
 patched:=src;
 if patched not like '%autodream.loan_deduction%' then
  patched:=regexp_replace(patched,E'\nbegin\r?\n',E'\nbegin\n if current_setting(''autodream.loan_deduction'',true)=txid_current()::text||'':''||new.id then return new;end if;\n');
 end if;
 patched:=regexp_replace(patched,$r$(kind='invoice' and (d\.)?state='confirmed'\)( and uc_supplier_adjustment_invoice\([a-z_.]+\) is null)?) then raise exception 'SUPPLIER_INVOICE_REQUIRED'$r$,'\1 then null','g');
 if patched=src then raise exception 'NOTHING_TO_FIX';end if;
 execute patched;
end $$;
select 'bill paid rules' as what,
 position('autodream.loan_deduction' in pg_get_functiondef('public.uc_company_payment_evidence()'::regprocedure))>0
 and position('SUPPLIER_INVOICE_REQUIRED' in pg_get_functiondef('public.uc_company_payment_evidence()'::regprocedure))=0
 and position('autodream.tally_pay' in pg_get_functiondef('public.uc_company_payment_evidence()'::regprocedure))>0 as ok;

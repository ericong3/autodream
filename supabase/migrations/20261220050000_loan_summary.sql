-- Bank loan money: the paper is the dealer's disbursement summary (kept as the payment's "invoice" document),
-- not a slip. Loan and customer money with a bank line in Tally (Money in) need no slip.
-- Receiving the loan money is never blocked by a missing summary.
create or replace function uc_outgoing_invoice_allowed(p_payment text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from payments p join cars c on c.id=p.car_id where p.id=p_payment and p.type='consignment_collection' and c.outgoing_consignment is not null and c.outgoing_consignment<>'null'::jsonb)
  or exists(select 1 from payments p where p.id=p_payment and p.type='loan_disbursement')
$$;
revoke all on function uc_outgoing_invoice_allowed(text) from public,anon,authenticated;

create or replace function public.uc_bank_line_bill(p_payment text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from uc_tally_out_pays x where x.payment_id=p_payment and x.undone_at is null)
  or exists(select 1 from uc_tally_out o where o.undone_at is null and o.kind='car' and o.bills @> jsonb_build_array(jsonb_build_object('id',p_payment)))
  or exists(select 1 from payments p join uc_tally_in a on a.car_id=p.car_id and a.undone_at is null
    and a.kind=case p.type when 'loan_disbursement' then 'loan_payout' when 'customer_collection' then 'customer_car' end
    where p.id=p_payment)
$$;

do $$ declare fn regprocedure;src text;new_src text;n int:=0;
 a text:='uc_company_invoice_type(p.type) and not exists(select 1 from uc_company_payment_documents d where d.payment_id=p.id and d.kind=''invoice''';
 b text:='(uc_company_invoice_type(p.type) or p.type=''loan_disbursement'') and not exists(select 1 from uc_company_payment_documents d where d.payment_id=p.id and d.kind=''invoice''';
begin
 for fn in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname='public' and (p.proname='uc_car_cases' or p.proname like 'uc_company_evidence%') and p.prosrc like '%uc_bank_line_bill(p.id) need_receipt%' loop
  src:=pg_get_functiondef(fn);
  new_src:=replace(src,a,b);
  if new_src<>src and src not like '%or p.type=''loan_disbursement'')%' then execute new_src;n:=n+1;end if;
 end loop;
 if n<2 then raise exception 'PATCH_NOT_APPLIED %',n;end if;
end $$;
select 'loan summary' as what,
 (select count(*) from pg_proc where prosrc like '%or p.type=''loan_disbursement'') and not exists%')>=2
 and uc_outgoing_invoice_allowed('none')=false as ok;

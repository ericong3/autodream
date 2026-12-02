-- One bank payment per person for their whole month's pay.
--
-- 1. Adds the missing "Source Commission Expense" account name. Source
--    commission entries already point at it (six from September, found on
--    25 Nov), and trade-in sourcing bills made by Confirm payroll use it too.
-- 2. Lets one bank payment cover a staff member's salary and allowance together
--    with their car commission, intake bonus and sourcing commission bills.
--    Bills for anyone else (repairs, suppliers, outside sourcing people) still
--    cannot share a payment with salary.
-- 3. Admin staff cannot open the bank slip on a staff member's commission,
--    intake bonus or sourcing bill, because one slip can now show their whole pay.
--
-- Neither patch depends on how the live rules are worded:
-- 2 adds one more condition where the "keep salary separate" error is raised,
-- and 3 wraps the document rule, keeping its old answer and adding one check.
-- Any surprise stops the script and nothing changes. Safe to run twice.
-- No money moves.
begin;

insert into ledger_accounts (id, name, type, investor_tagged) values
  ('acct-exp-source-comm', 'Source Commission Expense', 'expense', null)
on conflict (id) do nothing;

do $patch$
declare
  fn oid; def text; n integer;
  done_mark constant text := $q$and recipient_type='user')) then raise exception 'SEPARATE_SALARY_PAYMENTS'$q$;
  only_others constant text := $q$if exists(select 1 from payments where id=any(ids) and not uc_company_payroll_type(type) and not (type in ('salesman_commission','intake_bonus','source_commission') and recipient_type='user')) then raise exception 'SEPARATE_SALARY_PAYMENTS';end if;$q$;
begin
  -- 2. The bank payment rule that keeps salary apart from other bills.
  select count(*) into n from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname='public' and p.prosrc like '%SEPARATE_SALARY_PAYMENTS%';
  if n<>1 then raise exception 'STOP: expected 1 bank payment function with the salary rule, found %. Nothing changed.', n; end if;
  select p.oid into fn from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname='public' and p.prosrc like '%SEPARATE_SALARY_PAYMENTS%';
  def := pg_get_functiondef(fn);
  if position(done_mark in def)>0 then
    raise notice 'Salary rule already allows staff commission. Skipped.';
  else
    select count(*) into n from regexp_matches(def,$r$raise\s+exception\s+'SEPARATE_SALARY_PAYMENTS'\s*;$r$,'gi');
    if n<>1 or def !~* $r$\mids\s+text\[\]$r$ then
      raise exception 'STOP: the salary rule is not as expected. Nothing changed. Live text: %',
        replace(substring(def from greatest(1,position('SEPARATE_SALARY_PAYMENTS' in def)-300) for 340),E'\n',' / ');
    end if;
    -- Inside the existing "salary is mixed" check, only stop when a bill is
    -- neither salary nor this staff member's own car pay.
    execute regexp_replace(def,$r$raise\s+exception\s+'SEPARATE_SALARY_PAYMENTS'\s*;$r$,only_others,'i');
  end if;

  -- 3. Who can open a bill's documents.
  select count(*) into n from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname='public' and p.proname='uc_company_evidence_allows_before_one_payment';
  if n>0 then
    raise notice 'Document rule already wrapped. Skipped.';
  else
    select count(*) into n from pg_proc p join pg_namespace s on s.oid=p.pronamespace
     where s.nspname='public' and p.proname='uc_company_evidence_allows'
       and pg_get_function_identity_arguments(p.oid)='p_tier text, p_actor text, p_type text, p_recipient text, p_kind text';
    if n<>1 then raise exception 'STOP: the document rule is not as expected. Nothing changed.'; end if;
    alter function public.uc_company_evidence_allows(text,text,text,text,text) rename to uc_company_evidence_allows_before_one_payment;
    create function public.uc_company_evidence_allows(p_tier text,p_actor text,p_type text,p_recipient text,p_kind text)
      returns boolean language sql stable set search_path=public,pg_temp as $f$
      select uc_company_evidence_allows_before_one_payment(p_tier,p_actor,p_type,p_recipient,p_kind)
        and not (p_tier='admin' and coalesce(p_kind,'')='payment'
          and p_type in ('salesman_commission','intake_bonus','source_commission')
          and exists(select 1 from users u where u.id::text=p_recipient)) $f$;
    revoke all on function public.uc_company_evidence_allows(text,text,text,text,text) from public,anon,authenticated,service_role;
    revoke all on function public.uc_company_evidence_allows_before_one_payment(text,text,text,text,text) from public,anon,authenticated,service_role;
  end if;
end
$patch$;

commit;

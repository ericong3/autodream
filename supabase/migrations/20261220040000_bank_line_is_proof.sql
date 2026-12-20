-- A bank line is the payment proof. A bill or money-in already matched to a bank line in Tally
-- no longer asks for a payment slip (the invoice is still asked for). Undo in Tally brings the ask back.
create or replace function public.uc_bank_line_bill(p_payment text) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from uc_tally_out_pays x where x.payment_id=p_payment and x.undone_at is null)
  or exists(select 1 from uc_tally_out o where o.undone_at is null and o.kind='car' and o.bills @> jsonb_build_array(jsonb_build_object('id',p_payment)))
$$;
create or replace function public.uc_bank_line_money(p_money uuid) returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select exists(select 1 from uc_tally_in_money x join uc_tally_in a on a.id=x.answer_id where x.money_id=p_money and x.undone_at is null and a.undone_at is null)
  or exists(select 1 from uc_payment_claims k join uc_tally_marks t on t.claim_id=k.id where k.money_id=p_money and t.kind='same' and t.undone_at is null)
$$;
revoke all on function uc_bank_line_bill(text),uc_bank_line_money(uuid) from public,anon,authenticated;
grant execute on function uc_bank_line_bill(text),uc_bank_line_money(uuid) to service_role;

do $$ declare fn regprocedure;src text;new_src text;n int:=0;
 a text:='p.status=''transferred'' and not exists(select 1 from uc_company_payment_documents d where d.payment_id=p.id and d.kind=''payment'' and d.state=''confirmed'')';
begin
 for fn in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname='public' and p.proname in ('uc_car_cases','uc_doc_todo_before_cases') or (s.nspname='public' and p.proname like 'uc_company_evidence%' and p.prosrc like '%'||a||'%') loop
  src:=pg_get_functiondef(fn);
  new_src:=replace(src,a||' need_receipt',a||' and not uc_bank_line_bill(p.id) need_receipt');
  new_src:=replace(new_src,'m.slip_at is null','m.slip_at is null and not uc_bank_line_money(m.id)');
  if new_src<>src and src not like '%uc_bank_line_%' then execute new_src;n:=n+1;end if;
 end loop;
 if n<3 then raise exception 'PATCH_NOT_APPLIED %',n;end if;
end $$;
select 'bank line is proof' as what,
 (select count(*) from pg_proc where prosrc like '%uc_bank_line_bill(p.id) need_receipt%')>=2
 and (select count(*) from pg_proc where proname in ('uc_car_cases','uc_doc_todo_before_cases') and prosrc like '%uc_bank_line_money(m.id)%')=2 as ok;

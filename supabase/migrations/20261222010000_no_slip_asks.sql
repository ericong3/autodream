-- No more slip / receipt asks. The monthly bank statement in Tally is the payment proof.
-- Paperwork, the to-do list and the car's case only ask for the invoice (and loan summary, green card, agreement).
-- Missing bank lines are shown in the car's Money in & out and in Tally instead. Patches the live functions.
do $$ declare fn regprocedure;src text;new_src text;n int:=0;
begin
 for fn in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname='public' and (p.prosrc like '%and not uc_bank_line_bill(p.id) need_receipt%' or p.prosrc like '%m.slip_at is null and not uc_bank_line_money(m.id)%') loop
  src:=pg_get_functiondef(fn);
  new_src:=replace(src,'and not uc_bank_line_bill(p.id) need_receipt','and false need_receipt');
  new_src:=replace(new_src,'m.slip_at is null and not uc_bank_line_money(m.id)','false');
  if new_src<>src then execute new_src;n:=n+1;end if;
 end loop;
 if n<3 then raise exception 'PATCH_NOT_APPLIED %',n;end if;
end $$;
select 'no slip asks' as what,
 not exists(select 1 from pg_proc where prosrc like '%uc_bank_line_bill(p.id) need_receipt%' or prosrc like '%and not uc_bank_line_money(m.id)%')
 and (select count(*) from pg_proc where prosrc like '%and false need_receipt%')>=2 as ok;

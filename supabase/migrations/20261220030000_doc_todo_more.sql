-- Paperwork: the missing-papers list sent only the newest 500 items, so a car's older bills
-- did not show on its Paperwork step. Send up to 3,000. Changes only that number.
do $$ declare fn regprocedure;src text;n int:=0;
begin
 for fn in select p.oid::regprocedure from pg_proc p join pg_namespace s on s.oid=p.pronamespace
   where s.nspname='public' and p.prosrc like '%filter (where x.rn<=500)%' loop
  src:=pg_get_functiondef(fn);
  execute replace(src,'filter (where x.rn<=500)','filter (where x.rn<=3000)');
  n:=n+1;
 end loop;
 if n=0 then raise exception 'PATCH_NOT_APPLIED';end if;
end $$;
select 'paperwork list' as what, exists(select 1 from pg_proc where prosrc like '%filter (where x.rn<=3000)%')
  and not exists(select 1 from pg_proc where prosrc like '%filter (where x.rn<=500)%') as ok;

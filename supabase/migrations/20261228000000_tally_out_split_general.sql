-- Tally money out: one bank line can be car bills + a General part (e.g. Ventura: 15 cars' freight
-- + RM 1,200 cancellation charge). The left-over after the ticked bills can now be "general" with a
-- group (and note), besides "back" (to get back) and "customer" (top up).
-- Patches the LIVE save function (uc_tally_out_action_link); nothing else changes.
begin;

do $$
declare c text; src text; patched text;
begin
 -- 1. over_kind may be 'general'.
 for c in select conname from pg_constraint where conrelid='public.uc_tally_out'::regclass and contype='c' and pg_get_constraintdef(oid) like '%over_kind%' loop
  execute format('alter table public.uc_tally_out drop constraint %I',c);
 end loop;
 -- A group goes with a General answer, or with a car answer's General part.
 for c in select conname from pg_constraint where conrelid='public.uc_tally_out'::regclass and contype='c' and pg_get_constraintdef(oid) like '%grp IS NOT NULL%' and pg_get_constraintdef(oid) like '%general%' loop
  execute format('alter table public.uc_tally_out drop constraint %I',c);
 end loop;

 -- 2. The save: a car answer may carry a group only with overKind 'general'; the group is checked like a General answer.
 src:=pg_get_functiondef('public.uc_tally_out_action_link(text,text,jsonb)'::regprocedure);
 patched:=replace(src,
  $a$if p_data ?| array['group','why'] then raise exception 'INVALID';end if;$a$,
  $b$if p_data ? 'why' or (p_data ? 'group' and p_data->>'overKind' is distinct from 'general') then raise exception 'INVALID';end if;$b$);
 if patched=src then raise exception 'PATCH_1_NOT_APPLIED';end if;
 src:=patched;
 patched:=replace(src,
  $a$p_data->>'overKind' not in ('back','customer') then raise exception 'INVALID';end if;$a$,
  $b$p_data->>'overKind' not in ('back','customer','general') then raise exception 'INVALID';end if; if p_data->>'overKind'='general' then v_grp:=nullif(btrim(coalesce(p_data->>'group','')),''); if v_grp is null or length(v_grp)>60 or jsonb_typeof(p_data->'group')<>'string' then raise exception 'INVALID';end if;end if;$b$);
 if patched=src then raise exception 'PATCH_2_NOT_APPLIED';end if;
 execute patched;
end $$;
alter table public.uc_tally_out add constraint uc_tally_out_over_kind_check check (over_kind in ('back','customer','general'));
alter table public.uc_tally_out add constraint uc_tally_out_group_check check ((grp is not null)=(kind='general' or (kind='car' and over_kind='general' and over_cents>0)));

notify pgrst, 'reload schema';
commit;

-- Check: should say true.
select 'split general' as what,
 position('''back'',''customer'',''general''' in pg_get_functiondef('public.uc_tally_out_action_link(text,text,jsonb)'::regprocedure))>0
 and exists(select 1 from pg_constraint where conname='uc_tally_out_over_kind_check' and pg_get_constraintdef(oid) like '%general%')
 and exists(select 1 from pg_constraint where conname='uc_tally_out_group_check') as ok;

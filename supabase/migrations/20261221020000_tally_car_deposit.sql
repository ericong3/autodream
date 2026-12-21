-- Money out › General › Car deposit (money to a seller for a car we were buying). Money in › Deposit back
-- can tie to a Deposit or a Car deposit. Patches the live function (only this one condition changes).
do $$ declare src text;patched text;
begin
 src:=pg_get_functiondef('public.uc_tally_in_action_link(text,text,jsonb)'::regprocedure);
 patched:=replace(src,'o.grp is distinct from ''Deposit''','coalesce(o.grp,'''') not in (''Deposit'',''Car deposit'')');
 if patched=src then raise exception 'PATCH_NOT_APPLIED';end if;
 execute patched;
end $$;
select 'car deposit' as what,
 position('''Car deposit''' in pg_get_functiondef('public.uc_tally_in_action_link(text,text,jsonb)'::regprocedure))>0 as ok;

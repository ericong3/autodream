-- Name fix: Ting Ping Ling -> Ting Ping Liang (investor account + his login name).
begin;
update public.uc_investor_profiles set name = 'Ting Ping Liang' where lower(trim(name)) = 'ting ping ling';
update public.garage_building_staff set name = 'Ting Ping Liang' where lower(trim(name)) = 'ting ping ling';
update public.users set name = 'Ting Ping Liang' where lower(trim(name)) = 'ting ping ling';
commit;
select 'investor' as place, name from public.uc_investor_profiles where name ilike 'ting%'
union all select 'login', name from public.garage_building_staff where name ilike 'ting%'
union all select 'user', name from public.users where name ilike 'ting%';

-- Bonus campaign: count company-owned cars only.
-- The count already skipped consignment cars (in and out). It now also skips
-- cars bought with an investor's money. The rule stays the same: at least the
-- minimum units in a month, then the amount for every unit, split equally.
-- Months already confirmed keep their saved numbers. No money moves.
-- Safe to run twice. Ends with a read-only table of every campaign month.
begin;

create or replace function public.uc_bonus_investor_car(p_car text) returns boolean
language sql stable set search_path=public,pg_temp as $f$
 select exists(select 1 from uc_investor_cars i where i.car_id::text=p_car)
  or exists(select 1 from cars c where c.id::text=p_car and (
   coalesce(to_jsonb(c)->>'investor_id','')<>''
   or coalesce(to_jsonb(c)->>'investor_funded','false')='true'
   or coalesce(to_jsonb(c)->>'investor_tagged','false')='true'))
$f$;
revoke all on function public.uc_bonus_investor_car(text) from public,anon,authenticated;

do $patch$
declare def text; n integer;
begin
  def := pg_get_functiondef('public.used_car_bonus_preview(uuid,text)'::regprocedure);
  if position('uc_bonus_investor_car' in def)>0 then
    raise notice 'Bonus count already skips investor cars. Skipped.';
  else
    select count(*) into n from regexp_matches(def,$r$from\s+cars\s+c\s+where\s+$r$,'gi');
    if n<>1 then
      raise exception 'STOP: the bonus count is not as expected (found % car lists). Nothing changed. Live text: %', n,
        replace(substring(def from greatest(1,position('from cars' in def)-120) for 300),E'\n',' / ');
    end if;
    execute regexp_replace(def,$r$from\s+cars\s+c\s+where\s+$r$,'from cars c where not uc_bonus_investor_car(c.id::text) and ','i');
  end if;
end
$patch$;

commit;

-- Read only: what is saved for each campaign month.
select c.title as "Campaign",
 coalesce(m.month,'none confirmed') as "Month",
 m.snapshot->>'units' as "Units",
 m.snapshot->>'pool' as "Bonus pool",
 to_char(m.confirmed_at at time zone 'Asia/Kuala_Lumpur','DD Mon YYYY') as "Confirmed on",
 coalesce((select string_agg(p.recipient_name||' RM '||p.amount||' '||p.status, ', ' order by p.recipient_name)
   from payments p where p.type='campaign_bonus' and p.bonus_campaign_id=c.id and p.bonus_month=m.month),'none') as "Bonus bills",
 coalesce((select string_agg(x->>'label', ', ') from jsonb_array_elements(m.snapshot->'cars') x where uc_bonus_investor_car(x->>'id')),'none') as "Investor cars counted"
from used_car_bonus_campaigns c
left join used_car_bonus_months m on m.campaign_id=c.id
order by c.start_month, m.month;

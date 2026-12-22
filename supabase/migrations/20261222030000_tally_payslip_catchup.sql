-- Catch-up, run once after 20261218030000_tally_payslip.sql (run 22 Dec).
-- Bank lines answered in Tally BEFORE that SQL: the pay was only linked, still "to pay".
-- Each one is now paid on its bank date, exactly like a new answer.
-- Skipped (Eric, 22 Dec): Brandon Goh; a line with two different people (Fafa + Nurfaziera, 5 Jul);
-- a line that also has a car cost (to stop the cost being booked twice). Sammy Voon = VOON WU HAN
-- (the name is saved as 'Sammy Voon ' with a space on some pay). Safe to run again: only what is still to pay.
begin;
drop table if exists pg_temp.tally_catchup;
create temp table tally_catchup(bank_date date, bank_amount numeric, people text, result text);
do $$
declare a record;
begin
 for a in
  select t.id, t.marked_by, l.txn_date, l.amount,
   string_agg(distinct p.recipient_name, ' + ') as people,
   bool_or(p.recipient_name ilike '%brandon%') as brandon,
   bool_or((b->>'id') like '%:%') as has_cost,
   count(distinct case when upper(trim(p.recipient_name)) in ('SAMMY VOON','VOON WU HAN') then 'voon' else trim(p.recipient_name) end) as n_people
  from uc_tally_out t
  join bank_transactions l on l.id=t.line_id
  cross join lateral jsonb_array_elements(t.bills) b
  left join payments p on p.id=b->>'id'
  where t.undone_at is null and t.kind='car'
   and exists(select 1 from jsonb_array_elements(t.bills) b2 join payments q on q.id=b2->>'id'
     where q.status='pending' and not exists(select 1 from uc_tally_out_pays x where x.answer_id=t.id and x.payment_id=q.id and x.undone_at is null))
  group by t.id, t.marked_by, l.txn_date, l.amount
  order by l.txn_date
 loop
  if a.brandon then insert into tally_catchup values(a.txn_date,a.amount,a.people,'skipped · Brandon');
  elsif a.n_people>1 then insert into tally_catchup values(a.txn_date,a.amount,a.people,'skipped · two people');
  elsif a.has_cost then insert into tally_catchup values(a.txn_date,a.amount,a.people,'skipped · has a car cost');
  else
   begin
    perform uc_tally_out_pay(a.id, a.marked_by);
    insert into tally_catchup values(a.txn_date,a.amount,a.people,'paid');
   exception when others then
    insert into tally_catchup values(a.txn_date,a.amount,a.people,'skipped · '||sqlerrm);
   end;
  end if;
 end loop;
end $$;
commit;

-- Result: one row per bank line.
select bank_date::text, bank_amount, people, result from tally_catchup order by bank_date, people;

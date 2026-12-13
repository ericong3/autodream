-- Short and over (Director): every delivered car where the customer's money does not add up,
-- and the Director's answer for each one (why short / why over).
-- 'gaps' is read only. 'gap_answer' and 'gap_undo' only save the answer: no money, no books.
begin;

create table if not exists public.uc_money_gap_answers(
 id uuid primary key default gen_random_uuid(),
 car_id text not null,
 kind text not null check (kind in ('remind','monthly','deal','slip','refund','keep')),
 note text check (note is null or length(note)<=300),
 left_cents bigint not null,
 answered_by text not null,
 answered_at timestamptz not null default now(),
 undone_by text,
 undone_at timestamptz
);
-- One answer in force per car; old ones are kept (undone) as history.
create unique index if not exists uc_money_gap_answers_one on public.uc_money_gap_answers(car_id) where undone_at is null;
alter table public.uc_money_gap_answers enable row level security;
revoke all on public.uc_money_gap_answers from public,anon,authenticated;

alter function uc_payment_claim_action(text,text,jsonb) rename to uc_payment_claim_before_gaps;
create function public.uc_payment_claim_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;cid text;k text;n text;lc bigint;a uc_money_gap_answers;
begin
 if p_action not in ('gaps','gap_answer','gap_undo') then return uc_payment_claim_before_gaps(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both')
   and actor.role in ('director','admin'),false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'INVALID';end if;

 if p_action='gaps' then
  if exists(select 1 from jsonb_object_keys(p_data)) then raise exception 'INVALID';end if;
  -- Same numbers as the salesman's list and Money in: money due on the car, money recorded,
  -- slips still waiting, and the answer in force.
  return jsonb_build_object('cars',coalesce((select jsonb_agg(jsonb_build_object('carId',c2.id,
    'owed',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'type',p.type,'amountCents',coalesce(uc_commission_cents(to_jsonb(p)->'amount'),0),
      'leftCents',case when p.status='transferred' then 0 else greatest(0,coalesce(uc_commission_cents(to_jsonb(p)->'amount'),0)-uc_company_paid_cents(p.id)) end) order by p.created_at,p.id)
     from payments p where p.car_id=c2.id and p.type in ('customer_collection','loan_disbursement','consignment_collection','supplier_credit_collection')
      and p.status in ('pending','transferred') and not coalesce((to_jsonb(p)->>'obligation_replaced')::boolean,false)),'[]'::jsonb),
    'money',coalesce((select jsonb_agg(jsonb_build_object('amountCents',m.amount_cents,'deductionsCents',coalesce((select sum(d.amount_cents) from uc_money_deductions d where d.money_id=m.id),0)::bigint,
      'loanPaymentId',(select s.loan_payment_id from uc_money_deduction_sets s where s.money_id=m.id),'state',m.state,'receivedOn',m.received_on) order by m.received_on,m.recorded_at)
     from uc_money_received m where m.car_id=c2.id),'[]'::jsonb),
    'waitingCents',coalesce((select sum(x.amount_cents) from uc_payment_claims x where x.car_id=c2.id and x.state='waiting'),0)::bigint,
    'answer',(select jsonb_build_object('kind',g.kind,'note',g.note,'leftCents',g.left_cents,'by',coalesce(s.name,g.answered_by),'at',g.answered_at)
     from uc_money_gap_answers g left join garage_building_staff s on s.id=g.answered_by where g.car_id=c2.id and g.undone_at is null)) order by c2.id)
   from cars c2 where c2.status='delivered' and (c2.outgoing_consignment is null or c2.outgoing_consignment='null'::jsonb)),'[]'::jsonb));
 end if;

 -- Saving an answer: the Director only.
 if actor.role<>'director' then raise exception 'NOT_ALLOWED';end if;
 cid:=p_data->>'carId';
 if coalesce(cid,'')!~'^[A-Za-z0-9_-]{1,100}$' or not exists(select 1 from cars where id=cid and status='delivered') then raise exception 'INVALID';end if;

 if p_action='gap_undo' then
  if exists(select 1 from jsonb_object_keys(p_data) x where x<>'carId') then raise exception 'INVALID';end if;
  update uc_money_gap_answers set undone_by=p_actor,undone_at=now() where car_id=cid and undone_at is null returning * into a;
  if a.id is null then raise exception 'NOT_ALLOWED';end if;
  return jsonb_build_object('carId',cid,'undone',true);
 end if;

 -- gap_answer
 if exists(select 1 from jsonb_object_keys(p_data) x where x not in ('carId','kind','note','leftCents')) then raise exception 'INVALID';end if;
 k:=p_data->>'kind';n:=nullif(btrim(coalesce(p_data->>'note','')),'');
 if k is null or k not in ('remind','monthly','deal','slip','refund','keep') then raise exception 'INVALID';end if;
 if jsonb_typeof(p_data->'leftCents') is distinct from 'number' then raise exception 'INVALID';end if;
 lc:=(p_data->>'leftCents')::bigint;
 if lc=0 or abs(lc)>99999999999 then raise exception 'INVALID';end if;
 -- Short answers for short, over answers for over; "keep" needs a reason.
 if lc>0 and k not in ('remind','monthly','deal') or lc<0 and k not in ('slip','deal','refund','keep') then raise exception 'INVALID';end if;
 if k='keep' and n is null then raise exception 'REASON_REQUIRED';end if;
 if n is not null and length(n)>300 then raise exception 'INVALID';end if;
 update uc_money_gap_answers set undone_by=p_actor,undone_at=now() where car_id=cid and undone_at is null;
 insert into uc_money_gap_answers(car_id,kind,note,left_cents,answered_by) values(cid,k,n,lc,p_actor) returning * into a;
 return jsonb_build_object('carId',cid,'answer',jsonb_build_object('kind',a.kind,'note',a.note,'leftCents',a.left_cents,
  'by',coalesce((select name from garage_building_staff where id=p_actor),p_actor),'at',a.answered_at));
end $$;

revoke all on function uc_payment_claim_before_gaps(text,text,jsonb),uc_payment_claim_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_payment_claim_action(text,text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;

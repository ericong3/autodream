-- Customer payments proven by the salesman, confirmed by the Director.
-- On a delivered car the salesman keys what the customer paid (deposit, down
-- payment, balance): amount, date, how paid, and the slip. Nothing reaches the
-- bank or the books until the Director confirms it. Confirming records it as
-- money received (same checks, bank movement and journal as the Director's own
-- "Mark received"), with the salesman's slip attached. The Director can send it
-- back with a reason instead. Claims are permanent history: the only change is
-- waiting -> confirmed or waiting -> sent back, once.
begin;
do $$ begin
 if to_regclass('public.uc_money_received') is null or to_regprocedure('public.uc_money_received_action(text,text,jsonb)') is null
  or to_regclass('public.uc_money_deduction_sets') is null or to_regprocedure('public.uc_company_paid_cents(text)') is null
  or to_regprocedure('public.uc_commission_cents(jsonb)') is null or to_regprocedure('public.uc_investor_immutable()') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

create table public.uc_payment_claims(
 id uuid primary key default gen_random_uuid(),
 car_id text not null references cars(id),
 piece text not null check(piece in ('deposit','down','balance','other')),
 amount_cents bigint not null check(amount_cents between 1 and 100000000000),
 paid_on date not null,
 method text not null check(method in ('transfer','card','cash')),
 note text not null default '' check(length(note)<=300),
 slip_path text not null check(slip_path ~ '^payment-claims/[A-Za-z0-9_-]{1,100}/[0-9a-f]{64}\.(png|jpg|pdf)$'),
 slip_name text not null check(length(slip_name) between 1 and 120),
 slip_mime text not null check(slip_mime in ('image/png','image/jpeg','application/pdf')),
 slip_sha256 text not null check(slip_sha256 ~ '^[0-9a-f]{64}$'),
 submitted_by text not null references garage_building_staff(id),
 submitted_at timestamptz not null default now(),
 request_id text not null check(request_id ~ '^[A-Za-z0-9_-]{16,80}$'),
 payload jsonb not null,
 state text not null default 'waiting' check(state in ('waiting','confirmed','sent_back')),
 reviewed_by text references garage_building_staff(id),
 reviewed_at timestamptz,
 reason text check(reason is null or length(trim(reason)) between 1 and 300),
 money_id uuid unique references uc_money_received(id),
 unique(submitted_by,request_id),
 check((state='waiting')=(reviewed_at is null)),
 check((state='confirmed')=(money_id is not null)),
 check((state='sent_back')=(reason is not null)));
create index uc_payment_claims_car on uc_payment_claims(car_id,submitted_at);
create index uc_payment_claims_waiting on uc_payment_claims(submitted_at) where state='waiting';
alter table uc_payment_claims enable row level security;
revoke all on uc_payment_claims from public,anon,authenticated,service_role;

-- Only one later change: the Director's answer.
create function public.uc_payment_claims_guard() returns trigger language plpgsql set search_path=public,pg_temp as $$
declare a jsonb:=to_jsonb(new);b jsonb:=to_jsonb(old);r text[]:=array['state','reviewed_by','reviewed_at','reason','money_id'];
begin
 if tg_op='UPDATE' and old.state='waiting' and new.state in ('confirmed','sent_back') and (a-r)=(b-r) then return new;end if;
 raise exception 'IMMUTABLE_HISTORY';
end $$;
create trigger uc_payment_claims_fixed before update or delete on uc_payment_claims for each row execute function uc_payment_claims_guard();
create trigger uc_payment_claims_no_truncate before truncate on uc_payment_claims execute function uc_investor_immutable();

-- The car's salesman: the car's own salesperson, or else the buyer's assigned salesman.
create function public.uc_payment_claim_salesman(p_car text) returns text language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(nullif(c.assigned_salesperson,''),(select cu.assigned_sales_id from customers cu where cu.interested_car_id=c.id and (cu.cash_work_order is not null or cu.loan_work_order is not null) order by cu.id limit 1))
 from cars c where c.id=p_car $$;

create function public.uc_payment_claim_view(k uc_payment_claims) returns jsonb language sql stable security definer set search_path=public,pg_temp as $$
 select jsonb_build_object('id',k.id,'carId',k.car_id,'piece',k.piece,'amountCents',k.amount_cents,'paidOn',k.paid_on,'method',k.method,'note',k.note,
  'slipName',k.slip_name,'submittedBy',(select name from garage_building_staff where id=k.submitted_by),'submittedAt',k.submitted_at,
  'state',k.state,'reviewedBy',(select name from garage_building_staff where id=k.reviewed_by),'reviewedAt',k.reviewed_at,'reason',k.reason,'moneyId',k.money_id,
  'carPlate',(select car_plate from cars where id=k.car_id),'carName',(select concat_ws(' ',make,model) from cars where id=k.car_id)) $$;

create function public.uc_payment_claim_action(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;k uc_payment_claims;c cars;allowed text[];req text;amount bigint;day date;path text;file_part text;sha text;mime text;fname text;stored boolean;res jsonb;v_reason text;m_id uuid;
begin
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and (
   actor.role='salesperson' and p_action in ('submit_check','submit','mine','slip_read')
   or actor.role='director' and p_action in ('waiting','list','confirm','send_back','slip_read')
   or actor.role='admin' and p_action in ('waiting','list','slip_read')),false) then raise exception 'NOT_ALLOWED';end if;
 allowed:=case p_action when 'submit_check' then array['carId'] when 'submit' then array['carId','piece','amountCents','paidOn','method','note','requestId','path','fileName','mimeType']
  when 'mine' then array[]::text[] when 'waiting' then array[]::text[] when 'list' then array['carId']
  when 'confirm' then array['id','bankAccountId','bankReference','receivedOn'] when 'send_back' then array['id','reason'] when 'slip_read' then array['id'] end;
 if allowed is null or jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data) x where not(x=any(allowed))) then raise exception 'INVALID';end if;

 -- Before the slip is stored: the car must be this salesman's, and delivered.
 if p_action='submit_check' then
  select * into c from cars where id=p_data->>'carId';
  if c.id is null or uc_payment_claim_salesman(c.id) is distinct from p_actor then raise exception 'NOT_YOUR_CAR';end if;
  if c.status is distinct from 'delivered' or c.outgoing_consignment is not null and c.outgoing_consignment<>'null'::jsonb then raise exception 'CAR_NOT_DELIVERED';end if;
  return jsonb_build_object('ok',true);
 end if;
 if p_action='submit' then
  req:=p_data->>'requestId';if coalesce(req,'')!~'^[A-Za-z0-9_-]{16,80}$' then raise exception 'INVALID';end if;
  perform pg_advisory_xact_lock(hashtextextended('payment-claim:'||p_actor||':'||req,0));
  select * into k from uc_payment_claims where submitted_by=p_actor and request_id=req;
  if found then if k.payload is distinct from p_data then raise exception 'REQUEST_CHANGED';end if;return jsonb_build_object('claim',uc_payment_claim_view(k));end if;
  select * into c from cars where id=p_data->>'carId';
  if c.id is null or uc_payment_claim_salesman(c.id) is distinct from p_actor then raise exception 'NOT_YOUR_CAR';end if;
  if c.status is distinct from 'delivered' or c.outgoing_consignment is not null and c.outgoing_consignment<>'null'::jsonb then raise exception 'CAR_NOT_DELIVERED';end if;
  if coalesce(p_data->>'piece','') not in ('deposit','down','balance','other') or coalesce(p_data->>'method','') not in ('transfer','card','cash') then raise exception 'INVALID';end if;
  if jsonb_typeof(p_data->'amountCents') is distinct from 'number' or coalesce(p_data->>'amountCents','')!~'^[1-9][0-9]{0,10}$' then raise exception 'INVALID';end if;
  amount:=(p_data->>'amountCents')::bigint;
  day:=case when coalesce(p_data->>'paidOn','')~'^\d{4}-\d{2}-\d{2}$' then (p_data->>'paidOn')::date end;
  if day is null or day<date '2000-01-01' or day>(now() at time zone 'Asia/Kuala_Lumpur')::date then raise exception 'INVALID_DATE';end if;
  if jsonb_typeof(coalesce(p_data->'note','""'::jsonb))<>'string' or length(coalesce(p_data->>'note',''))>300 then raise exception 'INVALID';end if;
  -- The server stored the slip first, at a path named after the car and the file's own hash.
  path:=coalesce(p_data->>'path','');file_part:=split_part(path,'/',3);
  if split_part(path,'/',1)<>'payment-claims' or split_part(path,'/',2)<>c.id or file_part!~'^[0-9a-f]{64}\.(png|jpg|pdf)$' or split_part(path,'/',4)<>'' then raise exception 'INVALID';end if;
  sha:=substring(file_part from '^([0-9a-f]{64})\.');
  mime:=case when file_part like '%.pdf' then 'application/pdf' when file_part like '%.jpg' then 'image/jpeg' else 'image/png' end;
  fname:=trim(coalesce(p_data->>'fileName',''));
  if p_data->>'mimeType' is distinct from mime or length(fname) not between 1 and 120 or fname~'[[:cntrl:]/\\]' then raise exception 'INVALID';end if;
  if to_regclass('storage.objects') is not null then
   execute 'select exists(select 1 from storage.objects where bucket_id=$1 and name=$2)' into stored using 'finance-evidence',path;
   if not stored then raise exception 'UPLOAD_MISSING';end if;
  end if;
  perform pg_advisory_xact_lock(hashtextextended('payment-claim-car:'||c.id,0));
  if exists(select 1 from uc_payment_claims where car_id=c.id and slip_sha256=sha and state<>'sent_back') then raise exception 'DUPLICATE_SLIP';end if;
  insert into uc_payment_claims(car_id,piece,amount_cents,paid_on,method,note,slip_path,slip_name,slip_mime,slip_sha256,submitted_by,request_id,payload)
   values(c.id,p_data->>'piece',amount,day,p_data->>'method',trim(coalesce(p_data->>'note','')),path,fname,mime,sha,p_actor,req,p_data) returning * into k;
  return jsonb_build_object('claim',uc_payment_claim_view(k));
 end if;

 -- The salesman's delivered cars: what is owed to us, the money recorded, and the claims.
 if p_action='mine' then
  return jsonb_build_object('cars',coalesce((select jsonb_agg(jsonb_build_object('carId',c2.id,
    'owed',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'type',p.type,'amountCents',coalesce(uc_commission_cents(to_jsonb(p)->'amount'),0),
      'leftCents',case when p.status='transferred' then 0 else greatest(0,coalesce(uc_commission_cents(to_jsonb(p)->'amount'),0)-uc_company_paid_cents(p.id)) end) order by p.created_at,p.id)
     from payments p where p.car_id=c2.id and p.type in ('customer_collection','loan_disbursement','consignment_collection','supplier_credit_collection')
      and p.status in ('pending','transferred') and not coalesce((to_jsonb(p)->>'obligation_replaced')::boolean,false)),'[]'::jsonb),
    'money',coalesce((select jsonb_agg(jsonb_build_object('amountCents',m.amount_cents,'deductionsCents',coalesce((select sum(d.amount_cents) from uc_money_deductions d where d.money_id=m.id),0)::bigint,
      'loanPaymentId',(select s.loan_payment_id from uc_money_deduction_sets s where s.money_id=m.id),'state',m.state) order by m.received_on,m.recorded_at)
     from uc_money_received m where m.car_id=c2.id),'[]'::jsonb),
    'claims',coalesce((select jsonb_agg(uc_payment_claim_view(x) order by x.submitted_at) from uc_payment_claims x where x.car_id=c2.id),'[]'::jsonb)) order by c2.id)
   from cars c2 where c2.status='delivered' and (c2.outgoing_consignment is null or c2.outgoing_consignment='null'::jsonb) and uc_payment_claim_salesman(c2.id)=p_actor),'[]'::jsonb));
 end if;
 if p_action='waiting' then
  return jsonb_build_object('claims',coalesce((select jsonb_agg(uc_payment_claim_view(x) order by x.submitted_at) from uc_payment_claims x where x.state='waiting'),'[]'::jsonb));
 end if;
 if p_action='list' then
  if coalesce(p_data->>'carId','')='' then raise exception 'INVALID';end if;
  return jsonb_build_object('claims',coalesce((select jsonb_agg(uc_payment_claim_view(x) order by x.submitted_at) from uc_payment_claims x where x.car_id=p_data->>'carId'),'[]'::jsonb));
 end if;

 select * into k from uc_payment_claims where id=case when coalesce(p_data->>'id','')~'^[0-9a-fA-F-]{36}$' then (p_data->>'id')::uuid end;
 if k.id is null then raise exception 'NOT_ALLOWED';end if;
 if p_action='slip_read' then
  if actor.role='salesperson' and k.submitted_by<>p_actor then raise exception 'NOT_ALLOWED';end if;
  return jsonb_build_object('path',k.slip_path,'fileName',k.slip_name,'mimeType',k.slip_mime);
 end if;

 -- confirm / send_back: the Director's answer, once.
 select * into k from uc_payment_claims where id=k.id for update;
 if k.state<>'waiting' then
  if p_action='confirm' and k.state='confirmed' or p_action='send_back' and k.state='sent_back' then return jsonb_build_object('claim',uc_payment_claim_view(k));end if;
  raise exception 'NOT_WAITING';
 end if;
 if p_action='send_back' then
  v_reason:=trim(coalesce(p_data->>'reason',''));
  if jsonb_typeof(p_data->'reason') is distinct from 'string' or length(v_reason) not between 1 and 300 then raise exception 'REASON_REQUIRED';end if;
  update uc_payment_claims set state='sent_back',reviewed_by=p_actor,reviewed_at=now(),reason=v_reason where id=k.id returning * into k;
  return jsonb_build_object('claim',uc_payment_claim_view(k));
 end if;

 if jsonb_typeof(coalesce(p_data->'bankReference','""'::jsonb))<>'string' or jsonb_typeof(coalesce(p_data->'receivedOn','""'::jsonb))<>'string' then raise exception 'INVALID';end if;
 res:=uc_money_received_action(p_actor,'record',jsonb_build_object('carId',k.car_id,'amountCents',k.amount_cents,
  'receivedOn',coalesce(nullif(p_data->>'receivedOn',''),k.paid_on::text),'bankAccountId',p_data->>'bankAccountId','bankReference',coalesce(p_data->>'bankReference',''),
  'note',left(concat_ws(' · ','Customer '||case k.piece when 'deposit' then 'deposit' when 'down' then 'down payment' when 'balance' then 'balance' else 'payment' end,
    case k.method when 'transfer' then 'Bank transfer' when 'card' then 'Card' else 'Cash' end,'Keyed by '||coalesce((select name from garage_building_staff where id=k.submitted_by),'salesman'),nullif(k.note,'')),500),
  'requestId','claim_'||replace(k.id::text,'-','')));
 m_id:=(res->'entry'->>'id')::uuid;
 update uc_money_received set slip_path=k.slip_path,slip_name=k.slip_name,slip_mime=k.slip_mime,slip_sha256=k.slip_sha256,slip_by=k.submitted_by,slip_at=now() where id=m_id and slip_at is null;
 update uc_payment_claims set state='confirmed',reviewed_by=p_actor,reviewed_at=now(),money_id=m_id where id=k.id returning * into k;
 return jsonb_build_object('claim',uc_payment_claim_view(k),'entry',(select uc_money_received_view(r) from uc_money_received r where r.id=m_id));
end $$;

revoke all on function uc_payment_claims_guard(),uc_payment_claim_salesman(text),uc_payment_claim_view(uc_payment_claims),uc_payment_claim_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_payment_claim_action(text,text,jsonb) to service_role;
commit;

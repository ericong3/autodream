-- Bank tally (Director/admin): every money received in the app from the bank's start date
-- (each has its bank movement and books entry 'money-received:<id>'), with the car and the
-- salesman's slips that became this money. Read only: changes no data.
begin;

alter function uc_payment_claim_action(text,text,jsonb) rename to uc_payment_claim_before_bank_money;
create function public.uc_payment_claim_action(p_actor text,p_action text,p_data jsonb) returns jsonb
language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;
begin
 if p_action<>'bank_money' then return uc_payment_claim_before_bank_money(p_actor,p_action,p_data);end if;
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both')
   and actor.role in ('director','admin'),false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' or exists(select 1 from jsonb_object_keys(p_data)) then raise exception 'INVALID';end if;
 return jsonb_build_object('money',coalesce((select jsonb_agg(jsonb_build_object(
   'moneyId',m.id,'journalId','money-received:'||m.id,'carId',m.car_id,'amountCents',m.amount_cents,'receivedOn',m.received_on,'bankId',m.bank_id,
   'plate',c.car_plate,'carName',concat_ws(' ',c.make,c.model),
   'slips',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'piece',k.piece,'method',k.method,'amountCents',k.amount_cents,'paidOn',k.paid_on,
     'note',k.note,'slipName',k.slip_name,'submittedBy',(select name from garage_building_staff where id=k.submitted_by)) order by k.submitted_at)
    from uc_payment_claims k where k.money_id=m.id and k.state='confirmed'),'[]'::jsonb)) order by m.received_on,m.recorded_at)
  from uc_money_received m left join cars c on c.id=m.car_id where not m.before_opening),'[]'::jsonb));
end $$;

revoke all on function uc_payment_claim_before_bank_money(text,text,jsonb),uc_payment_claim_action(text,text,jsonb) from public,anon,authenticated,service_role;
grant execute on function uc_payment_claim_action(text,text,jsonb) to service_role;

notify pgrst,'reload schema';
commit;

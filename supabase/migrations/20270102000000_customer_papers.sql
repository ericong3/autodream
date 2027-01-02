-- Papers box on the customer page (used car). Files sit in a private bucket that only the
-- server can read. Salesman: own customers. Admin and Director: every customer.
--  * start gives an upload place, finish shows the paper once the file is really there.
--  * remove hides the paper at once; the server then deletes the file and calls swept.
--  * A customer deleted elsewhere leaves no files: start also hands back left-over files to delete.
begin;
do $$ begin
 if to_regclass('public.garage_building_staff') is null or to_regclass('public.customers') is null or to_regclass('public.loan_cases') is null then raise exception 'PREREQUISITE_MIGRATIONS_MISSING';end if;
end $$;

do $$ declare is_public boolean; begin
 if to_regclass('storage.buckets') is not null then
  execute $q$insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
   values('customer-papers','customer-papers',false,41943040,array['application/pdf']) on conflict (id) do nothing$q$;
  execute $q$select public from storage.buckets where id='customer-papers'$q$ into is_public;
  if is_public is distinct from false then raise exception 'CUSTOMER_PAPERS_BUCKET_NOT_PRIVATE';end if;
  if not exists(select 1 from pg_policies where schemaname='storage' and tablename='objects' and policyname='customer_papers_service_only') then
   execute $q$create policy customer_papers_service_only on storage.objects as restrictive for all to anon,authenticated
    using(bucket_id<>'customer-papers') with check(bucket_id<>'customer-papers')$q$;
  end if;
 end if;
end $$;

create table public.uc_customer_papers(
 id uuid primary key default gen_random_uuid(),
 customer_id text not null,
 file_name text not null check(length(trim(file_name)) between 1 and 120),
 pages int check(pages between 1 and 2000),
 size_bytes bigint not null check(size_bytes between 1 and 41943040),
 state text not null default 'uploading' check(state in ('uploading','saved','deleted')),
 created_by text not null references garage_building_staff(id),
 created_at timestamptz not null default now(),
 saved_at timestamptz,
 check(state<>'saved' or saved_at is not null));
create index uc_customer_papers_customer on uc_customer_papers(customer_id);
alter table uc_customer_papers enable row level security;
revoke all on uc_customer_papers from public,anon,authenticated,service_role;

create function public.uc_customer_papers(p_actor text,p_action text,p_data jsonb) returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare actor garage_building_staff;c customers;r uc_customer_papers;cid text;stored boolean;want uuid[];
begin
 select * into actor from garage_building_staff where id=p_actor;
 if actor.id is null or not coalesce(actor.enabled and actor.registration_status='active' and actor.business_access in ('used_car','both') and actor.role in ('director','admin','salesperson'),false) then raise exception 'NOT_ALLOWED';end if;
 if jsonb_typeof(p_data) is distinct from 'object' then raise exception 'INVALID';end if;

 -- Called by the server only, after the files are gone from storage.
 if p_action='swept' then
  delete from uc_customer_papers p where p.id in (select value::uuid from jsonb_array_elements_text(p_data->'ids'))
   and (p.state='deleted' or p.state='uploading' and p.created_at<now()-interval '1 day' or not exists(select 1 from customers x where x.id::text=p.customer_id));
  return jsonb_build_object('ok',true);
 end if;

 if p_action in ('finish','open','remove') then
  select * into r from uc_customer_papers where id=(p_data->>'id')::uuid for update;
  if r.id is null or r.state='deleted' or p_action='open' and r.state<>'saved' then raise exception 'PAPER_NOT_FOUND';end if;
  cid:=r.customer_id;
 elsif p_action in ('list','start','copy') then cid:=p_data->>'customerId';
 else raise exception 'INVALID';end if;

 select * into c from customers where id::text=cid;
 if c.id is null then raise exception 'CUSTOMER_NOT_FOUND';end if;
 if actor.role='salesperson' and c.assigned_sales_id::text is distinct from actor.id then raise exception 'NOT_ALLOWED';end if;

 if p_action='list' then
  return jsonb_build_object('papers',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'fileName',p.file_name,'pages',p.pages,'sizeBytes',p.size_bytes,'savedAt',p.saved_at,
   'by',(select s.name from garage_building_staff s where s.id=p.created_by)) order by p.saved_at desc,p.id) from uc_customer_papers p where p.customer_id=cid and p.state='saved'),'[]'::jsonb));
 end if;

 if p_action='start' then
  if coalesce(c.is_dead,false) or coalesce(c.is_trashed,false) or coalesce(c.delivered,false) then raise exception 'CUSTOMER_NOT_ACTIVE';end if;
  if (select count(*) from uc_customer_papers p where p.customer_id=cid and p.state='saved')>=50 then raise exception 'TOO_MANY_PAPERS';end if;
  insert into uc_customer_papers(customer_id,file_name,pages,size_bytes,created_by)
   values(cid,trim(p_data->>'fileName'),(p_data->>'pages')::int,(p_data->>'sizeBytes')::bigint,actor.id) returning * into r;
  return jsonb_build_object('id',r.id,'path','papers/'||r.id||'.pdf','sweep',coalesce((select jsonb_agg(x.id) from
   (select p.id from uc_customer_papers p where p.state='deleted' or p.state='uploading' and p.created_at<now()-interval '1 day'
     or not exists(select 1 from customers y where y.id::text=p.customer_id) limit 20) x),'[]'::jsonb));
 end if;

 if p_action='copy' then
  -- Papers ticked on the loan form. An existing case must belong to this customer.
  if exists(select 1 from loan_cases l where l.id::text=p_data->>'caseId' and l.customer_id::text is distinct from cid) then raise exception 'NOT_ALLOWED';end if;
  select array_agg(value::uuid) into want from jsonb_array_elements_text(p_data->'ids');
  if want is null or (select count(*) from uc_customer_papers p where p.id=any(want) and p.customer_id=cid and p.state='saved')<>cardinality(want) then raise exception 'PAPER_NOT_FOUND';end if;
  return jsonb_build_object('files',(select jsonb_agg(jsonb_build_object('id',p.id,'fileName',p.file_name,'path','papers/'||p.id||'.pdf') order by p.saved_at,p.id) from uc_customer_papers p where p.id=any(want)));
 end if;

 if p_action='finish' then
  if to_regclass('storage.objects') is not null then
   execute 'select exists(select 1 from storage.objects where bucket_id=$1 and name=$2)' into stored using 'customer-papers','papers/'||r.id||'.pdf';
   if not stored then raise exception 'UPLOAD_MISSING';end if;
  end if;
  update uc_customer_papers set state='saved',saved_at=coalesce(saved_at,now()) where id=r.id;
  return jsonb_build_object('id',r.id,'saved',true);
 end if;

 if p_action='remove' then update uc_customer_papers set state='deleted' where id=r.id;end if;
 return jsonb_build_object('id',r.id,'fileName',r.file_name,'path','papers/'||r.id||'.pdf');
end $$;
revoke all on function uc_customer_papers(text,text,jsonb) from public,anon,authenticated;
grant execute on function uc_customer_papers(text,text,jsonb) to service_role;
commit;

-- Check: ok must be true
select to_regclass('public.uc_customer_papers') is not null
 and not has_table_privilege('anon','public.uc_customer_papers','select')
 and not has_function_privilege('anon','public.uc_customer_papers(text,text,jsonb)','execute')
 and has_function_privilege('service_role','public.uc_customer_papers(text,text,jsonb)','execute') as ok;

// Disposable local PGlite rehearsal only. Never connects to Supabase.
// node tests/investor-recoveries-db.integration.mjs <path-to-pglite-package>
// Investor car bills only: supplier invoice before approval, payment receipt
// before bill money, and investor document reads limited to their own cars.
import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {pathToFileURL} from 'node:url';import {resolve} from 'node:path';
const root=process.argv[2];if(!root)throw Error('Supply the temporary PGlite package path.');
const {createFinanceRehearsal}=await import('./helpers/finance-rehearsal.mjs');const db=await createFinanceRehearsal(root);
const migration=n=>readFileSync(new URL('../supabase/migrations/'+n,import.meta.url),'utf8');
const REQUIRED_DOCUMENTS='20261104090000_investor_required_documents.sql';
try{
 // storage.objects stands in for the private bucket, so proof_confirm really
 // checks that the file exists. storage.buckets is absent (setup skipped).
 await db.exec(`create role anon;create role authenticated;create role service_role;create schema extensions;
 create schema storage;create table storage.objects(bucket_id text not null,name text not null,primary key(bucket_id,name));
 create table garage_building_staff(id text primary key,name text,username text,password text,enabled boolean default true,role text,business_access text);
 create table garage_building_sessions(user_id text);
 create table users(id text primary key,name text,username text,password text,role text,business_access text,phone text,monthly_target numeric,cars_in_month integer);
 create table cars(id text primary key,make text,model text,year integer,car_plate text,photo text,status text,investor_id text,investor_split numeric,trade_in_source_car_id text,purchase_price numeric,consignment jsonb,outgoing_consignment jsonb,misc_costs jsonb default '[]'::jsonb);
 create table repairs(id text primary key,car_id text references cars(id),type_of_repair text,parts jsonb default '[]',labour_cost numeric default 0,total_cost numeric default 0,status text,location text,receipt_photo text,actual_cost numeric,completed_at text,notes text);
 create table payments(id text primary key,car_id text,type text constraint payments_type_check check(type in ('salesman_commission','intake_bonus','source_commission','repair','misc_cost','consignment_payout','consignment_collection','panel_charge','investor_payout','customer_refund','customer_collection','loan_disbursement','expense_claim','purchase_settlement','salary','allowance','campaign_bonus')),status text,amount numeric,claim_confirmed_by text,claim_confirmed_at timestamptz,description text,recipient_name text);
 create table payslips(id text primary key,user_id text);
 create table investor_transactions(id text primary key);
 create table bank_transactions(id text primary key);
 create table bank_statement_uploads(id text primary key);
 insert into garage_building_staff(id,name,username,password,role,business_access) values('d','Director','director','discarded','director','both'),('a','Admin','admin','discarded','admin','used_car'),
  ('i','Own investor','investor','discarded','investor','used_car'),('other','Other investor','other','discarded','investor','used_car'),('loner','Unlinked investor','loner','discarded','investor','used_car');
 insert into cars(id,make,model,status,purchase_price) values('car-own','Toyota','Vios','available',50000),('car-rival','Honda','City','available',50000);`);
 // Install order: every prepared investor migration through 080000, then this one.
 await db.exec("select set_config('autodream.private_finance_ready','reviewed-20261104',false)");
 for(const file of ['20260720_ledger_accounts.sql','20260720_journal_entries.sql','20261021010000_autodream_staff_invitations.sql','20261104000000_investor_capital_foundation.sql',
  '20261104010000_investor_car_expenses.sql','20261104020000_investor_activation.sql','20261104030000_investor_journal_integration.sql','20261104040000_private_claim_posting.sql',
  '20261104050000_private_finance_lockdown.sql','20261104060000_investor_car_registration.sql','20261104070000_investor_repair_bills.sql','20261104080000_investor_misc_bills.sql',
  REQUIRED_DOCUMENTS])await db.exec(migration(file));


 await db.exec("alter table payments add column recipient_type text constraint payments_recipient_type_check check(recipient_type in ('user','external_salesman','workshop','dealer','merchant','customer'));alter table payments add column recipient_id text");
 await db.exec(migration('20261104100000_company_payment_documents.sql'));
 await db.exec(migration('20261104110000_investor_money_documents.sql'));

 await db.exec(migration('20261104120000_investor_staff_claims.sql'));
 await db.exec(migration('20261104121000_investor_claim_invoice_access.sql'));
 await db.exec("insert into garage_building_staff(id,name,username,password,role,business_access) values('s','Staff','staff','discarded','salesperson','used_car'),('peer','Peer','peer','discarded','mechanic','used_car')");

 await db.exec("alter table cars add column assigned_salesperson text;alter table cars add column sales_commission numeric;alter table cars add column is_recon boolean default false;alter table cars add column waive_commission boolean default false;alter table cars add column is_staff_sale boolean default false;alter table cars add column price_floor numeric;alter table cars add column intake_commission numeric;alter table cars add column source_commission numeric;alter table cars add column source_type text;alter table cars add column source_salesman_id text;alter table cars add column external_salesman_id text;alter table cars add column commission_credited_early boolean default false;alter table cars add column commission_credited_month text;alter table cars add column final_deal jsonb;alter table cars add column date_added text default '2026-11-01';alter table payments add column created_at timestamptz;alter table payments add column transferred_at timestamptz;alter table payments add column transferred_by text;alter table payments add column bank_name text;alter table payments add column account_number text;alter table payments add column account_holder text");
 await db.exec("create table customers(id text primary key,interested_car_id text,assigned_sales_id text,commission numeric,cash_work_order jsonb,loan_work_order jsonb,delivered boolean default false,delivered_at text);create table external_salesmen(id text primary key,name text,bank text,bank_account text);insert into users(id,name,role) values('s','Staff','salesperson');insert into external_salesmen values('external','Outside salesperson','Bank','123');insert into cars(id,make,model,status,purchase_price) values('car-low','Toyota','Vios','available',50000),('car-zero','Toyota','Vios','available',50000),('car-missing','Toyota','Vios','available',50000),('car-recon','Toyota','Vios','available',50000),('car-customer','Toyota','Vios','available',50000)");
 await db.exec(migration('20261104130000_investor_commission_bills.sql'));

 await db.exec(migration('20261105010000_investor_sale_recoveries.sql'));
 await db.exec("alter table customers add column name text;update cars set waive_commission=true;insert into customers(id,interested_car_id,assigned_sales_id,commission,cash_work_order,name) values('buyer','car-own','s',0,'{}','Buyer')");

 await db.exec(migration('20261105000000_trade_in_funding_choices.sql'));await db.exec(migration('20261105020000_investor_trade_in_application.sql'));
 await db.exec("alter table cars add column settlement_amount numeric;update cars set waive_commission=true;update cars set trade_in_source_car_id='car-own',purchase_price=40000,settlement_amount=0 where id='car-rival';update cars set trade_in_source_car_id='car-own',purchase_price=10000,settlement_amount=0 where id='car-zero'");

 await db.exec("alter table payments add column if not exists notes text;alter table payments add column if not exists receipt_url text;alter table payments add column if not exists description text;alter table payments add column if not exists recipient_name text;alter table payments add column if not exists claim_confirmed_at timestamptz");
 await db.exec(migration('20261105030000_company_bank_payments.sql'));

 await db.exec(migration('20261105040000_investor_trade_in_lenders.sql'));
 await db.exec("update cars set trade_in_source_car_id='car-own',purchase_price=40000,settlement_amount=10000 where id='car-rival';update cars set waive_commission=true");
 await db.exec("alter table cars add column if not exists money_received boolean default false;alter table cars add column if not exists disbursement_status text;alter table cars add column if not exists disbursement_amount numeric;alter table cars add column if not exists disbursement_expected_amount numeric;alter table cars add column if not exists disbursement_date text");
 await db.exec(migration('20261105050000_company_bank_receipts.sql'));await db.exec(migration('20261105060000_company_trade_in_application.sql'));
 await db.exec("alter table cars add column if not exists colour text;alter table cars add column if not exists settlement_recipient text");
 await db.exec(migration('20261105070000_company_car_purchases.sql'));
 await db.exec("alter table payments add column if not exists repair_job_id text;alter table payments add column if not exists misc_cost_id text;alter table cars add column if not exists disbursement_charges jsonb;alter table cars add column if not exists panel_charge_amount numeric;alter table cars add column if not exists panel_dealer_id text");
 await db.exec("create table dealers(id text primary key,name text,\"bankName\" text,\"bankAccountNumber\" text,\"bankAccountHolder\" text);insert into dealers values('dealer-one','Dealer One','Bank','123456','Dealer One'),('dealer','Dealer','Bank','654321','Dealer')");
 await db.exec(migration('20261105080000_incoming_consignment_finance.sql'));
 await db.exec(migration('20261105090000_consignment_bill_corrections.sql'));
 await db.exec(migration('20261105110000_investor_withdrawal_destinations.sql'));
 await db.exec(migration('20261105120000_finance_opening_review.sql'));
 await db.exec(migration('20261105130000_consignment_settlement_adjustments.sql'));
 await db.exec(migration('20261105140000_consignment_supplier_adjustments.sql'));
 await db.exec('alter table cars add column delivery_collected boolean');
 await db.exec(migration('20261105141201_outgoing_consignment_collections.sql'));await db.exec(migration('20261105150000_company_panel_bills.sql'));
 await db.exec(migration('20261119000000_consignment_trade_ins.sql'));
 await db.exec(migration('20261120001100_consignment_commission_id_types.sql'));
 await db.exec(migration('20261120001200_consignment_blank_salesperson.sql'));
 await db.exec(migration('20261120001300_documents_to_follow.sql'));
 await db.exec(migration('20261120001400_money_received.sql'));
 await db.exec(migration('20261120001500_document_todo.sql'));
 // Investor deals live in the investor migrations; a stand-in is enough here.
 await db.exec("create table if not exists uc_investor_deals(car_id text primary key,state text not null)");
 await db.exec(migration('20261120001600_car_cases.sql'));
 await db.exec(migration('20261121000200_loan_deductions.sql'));
 await assert.rejects(()=>db.exec("update cars set investor_id='i' where id='car-own'"),/USE_INVESTOR_ACCOUNTS/);
 await assert.rejects(()=>db.exec("insert into journal_entries(id,date,description,source_type,source_id,lines) values('legacy-investor-bypass',current_date,'Legacy investor write','car_sold','old','[{\"accountId\":\"acct-inv-investor\",\"debit\":1,\"credit\":0},{\"accountId\":\"acct-investor-payable\",\"debit\":0,\"credit\":1}]')"),/USE_INVESTOR_POSTING/);
 let n=0;const req=()=> 'consign_test_'+String(++n).padStart(8,'0');
 const call=async(fn,actor,action,data={})=>(await db.query('select '+fn+'($1,$2,$3) result',[actor,action,data])).rows[0].result;
 const cf=(action,data={})=>call('uc_consignment_finance','d',action,data);
 const day=(await db.query("select to_char(now() at time zone 'Asia/Kuala_Lumpur','YYYY-MM-DD') d")).rows[0].d;
 await db.query("insert into journal_entries(id,date,description,source_type,source_id,lines) values('legacy-bank-before-cutover',$1,'Existing bank ledger','legacy_opening','legacy','[{\"accountId\":\"acct-bank-operating\",\"debit\":40000,\"credit\":0},{\"accountId\":\"acct-equity\",\"debit\":0,\"credit\":40000}]')",[day]);
 const bank=(await call('uc_investor_activation','d','save_bank',{name:'Bank',openingDate:day,openingCents:10000000,requestId:req()})).bank;
 assert.equal(Number((await db.query("select sum((l->>'debit')::numeric-(l->>'credit')::numeric) amount from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where l->>'accountId'='acct-bank-operating'")).rows[0].amount),0);
 assert.equal(Number((await db.query('select legacy_bank_cents from uc_bank_opening_reviews where bank_id=$1',[bank.id])).rows[0].legacy_bank_cents),4000000);
 assert.equal(Number((await db.query('select difference_cents from uc_bank_opening_reviews where bank_id=$1',[bank.id])).rows[0].difference_cents),6000000);
 const previousDay=(await db.query("select to_char($1::date-1,'YYYY-MM-DD') d",[day])).rows[0].d;const secondBank=(await call('uc_investor_activation','d','save_bank',{name:'Second bank',openingDate:previousDay,openingCents:0,requestId:req()})).bank;assert.equal(Number((await db.query('select legacy_bank_cents from uc_bank_opening_reviews where bank_id=$1',[secondBank.id])).rows[0].legacy_bank_cents),0);
 await assert.rejects(()=>db.exec("insert into journal_entries(id,date,description,source_type,source_id,lines) values('legacy-bank-after-cutover',current_date,'Wrong old bank path','legacy_money','bad','[{\"accountId\":\"acct-bank-operating\",\"debit\":1,\"credit\":0},{\"accountId\":\"acct-equity\",\"debit\":0,\"credit\":1}]')"),/USE_REGISTERED_BANK/);
 const bankData=()=>({paidOn:day,bankAccountId:bank.id,bankReference:req()});
 await db.exec("insert into cars(id,make,model,colour,status,purchase_price,settlement_amount,consignment,waive_commission) values('consign-one','Toyota','Vios','White','delivered',50000,0,'{\"terms\":\"profit_split\",\"splitPercent\":30,\"dealer\":\"Dealer One\"}',true);insert into customers(id,name,interested_car_id,cash_work_order) values('consign-customer','Buyer','consign-one','{\"sellingPrice\":70000}')");
 const preview=(await cf('preview_open',{carId:'consign-one'})).preview;
 await assert.rejects(()=>call('uc_consignment_finance','a','open',{carId:'consign-one',expectedRevision:preview.sourceRevision,requestId:req()}),/NOT_ALLOWED/);
 const body={carId:'consign-one',expectedRevision:preview.sourceRevision,requestId:req()};const opened=await cf('open',body);assert.equal(opened.case.revenue_cents,7000000);assert.equal(opened.car.consignment_finance_open,true);assert.equal((await cf('open',body)).case.car_id,'consign-one');await assert.rejects(()=>cf('open',{...body,expectedRevision:'changed'}),/REQUEST_CHANGED/);
 const customerPay=opened.case.customer_payment_id;
 const evidence=async(paymentId,kind)=>{const d=await call('uc_company_evidence','d','prepare',{paymentId,kind,fileName:kind+'.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0'),requestId:req()});await db.query("insert into storage.objects values('finance-evidence',$1)",[d.path]);await call('uc_company_evidence','d','confirm',{documentId:d.documentId});return d.documentId;};
 const cashProof=await evidence(customerPay,'payment');const cash=await call('uc_company_bank_receipt','d','record',{paymentId:customerPay,amountCents:2000000,receiptDocumentId:cashProof,...bankData(),requestId:req()});assert.equal(cash.car.money_received,false);
 const held=(await call('uc_company_bank_money','d','banks',{})).company;assert.equal(held.consignmentHeldCents,2000000);assert.equal(held.availableCents,10000000);
 const contract=await cf('proof_prepare',{carId:'consign-one',fileName:'agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[contract.path]);await cf('proof_confirm',{documentId:contract.documentId});
 await db.exec("insert into repairs(id,car_id,status,actual_cost,total_cost) values('consign-repair','consign-one','done',3500,3500);insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name,repair_job_id) values('consign-repair-bill','consign-one','repair','pending',3500,'workshop','workshop','Workshop','consign-repair')");
 // The invoice can follow: the review passes and the bill shows on the missing list until it is uploaded.
 assert.equal((await cf('snapshot',{carId:'consign-one'})).reviewIssue,null);
 const missingBill=async()=>(await call('uc_company_evidence','d','missing',{})).items.find(x=>x.paymentId==='consign-repair-bill');
 assert.equal((await missingBill())?.needInvoice,true);
 await evidence('consign-repair-bill','invoice');assert.equal(await missingBill(),undefined);
 const review=(await cf('snapshot',{carId:'consign-one'})).review;assert.equal(review.costCents,350000);assert.equal(review.dealerPayableCents,5495000);assert.equal(review.companyResultCents,1155000);
 await assert.rejects(()=>cf('approve',{carId:'consign-one',expectedRevision:'0'.repeat(32),costsConfirmed:true,requestId:req()}),/SOURCE_CHANGED/);
 // Withholding cannot bypass the unapproved panel bill gate.
 await db.exec('BEGIN');
 await db.exec("insert into payments(id,car_id,type,status,amount,recipient_name) values('unapproved-panel','consign-one','panel_charge','pending',100,'Panel dealer')");
 const panelProof=await evidence('unapproved-panel','payment'),panelCashProof=await evidence(customerPay,'payment');
 await assert.rejects(()=>call('uc_company_bank_receipt','d','record',{paymentId:customerPay,amountCents:10000,receiptDocumentId:panelCashProof,withheldBills:[{paymentId:'unapproved-panel',amountCents:10000,documentId:panelProof}],...bankData(),requestId:req()}),/PAYMENT_WORKFLOW_REQUIRED/);
 await db.exec('ROLLBACK');
 // A forged matching-amount payout cannot become the approved beneficiary.
 await db.exec('BEGIN');
 await db.query("insert into payments(id,car_id,type,status,amount,recipient_name,account_number) values('forged-payout','consign-one','consignment_payout','pending',54950,'Attacker','wrong')");
 const forgedReview=(await cf('snapshot',{carId:'consign-one'})).review;
 await assert.rejects(()=>cf('approve',{carId:'consign-one',expectedRevision:forgedReview.sourceRevision,costsConfirmed:true,requestId:req()}),/EXISTING_PAYMENT_REVIEW_REQUIRED/);
 await db.exec('ROLLBACK');
 // Without an agreement only the Director can approve, and only with it marked to follow.
 const rejectsIn=async(fn,re)=>{await db.exec('savepoint follow');await assert.rejects(fn,re);await db.exec('rollback to savepoint follow');};
 await db.exec('BEGIN');await db.exec('set local session_replication_role=replica');await db.exec("delete from uc_consignment_documents where car_id='consign-one'");await db.exec('set local session_replication_role=origin');const noAgreement=(await cf('snapshot',{carId:'consign-one'})).review.sourceRevision;
 await rejectsIn(()=>cf('approve',{carId:'consign-one',expectedRevision:noAgreement,costsConfirmed:true,requestId:req()}),/CONSIGNMENT_CONTRACT_REQUIRED/);
 await rejectsIn(()=>call('uc_consignment_finance','a','approve',{carId:'consign-one',expectedRevision:noAgreement,costsConfirmed:true,documentsToFollow:true,requestId:req()}),/NOT_ALLOWED/);
 await rejectsIn(()=>cf('approve',{carId:'consign-one',expectedRevision:noAgreement,costsConfirmed:true,documentsToFollow:false,requestId:req()}),/INVALID/);
 const followed=await cf('approve',{carId:'consign-one',expectedRevision:noAgreement,costsConfirmed:true,documentsToFollow:true,requestId:req()});assert.equal(followed.case.approved_by,'d');
 assert.equal((await cf('snapshot',{carId:'consign-one'})).agreementToFollow.approvedByName,'Director');
 assert.ok((await call('uc_company_evidence','a','missing',{})).agreements.some(x=>x.carId==='consign-one'&&x.approved));
 assert.equal((await db.query("select current_setting('autodream.agreement_to_follow',true) v")).rows[0].v,'');
 await db.exec('ROLLBACK');
 const approved=await cf('approve',{carId:'consign-one',expectedRevision:review.sourceRevision,costsConfirmed:true,requestId:req()});assert.equal(approved.case.approved_by,'d');assert.equal(approved.case.settlement.companyResultCents,1155000);
 assert.equal(Number((await db.query("select coalesce(sum((l->>'credit')::numeric-(l->>'debit')::numeric),0) amount from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='consign-one' and l->>'accountId'='acct-consign-clearing'")).rows[0].amount),0);
 const dealerPay=approved.case.dealer_payment_id,proof=await evidence(dealerPay,'payment');const pay={...bankData(),allocations:[{paymentId:dealerPay,amountCents:1000000,documentId:proof}],requestId:req()};
 const paid=await call('uc_company_bank_money','d','record',pay);await evidence(dealerPay,'invoice');assert.equal(paid.payments[0].bank_paid_cents,1000000);assert.equal(paid.payments[0].status,'pending');
 assert.equal((await db.query('select uc_registered_bank_position($1) cents',[bank.id])).rows[0].cents,11000000);
 await assert.rejects(()=>db.exec("update payments set amount=1 where id='"+dealerPay+"'"),/CONSIGNMENT_HISTORY_LOCKED|EVIDENCE_REVIEW_REQUIRED|BANK_PAYMENT_IMMUTABLE/);
 await assert.rejects(()=>db.exec("update cars set consignment='{}' where id='consign-one'"),/USE_CONSIGNMENT_FINANCE/);
 await assert.rejects(()=>db.exec("update cars set money_received=true where id='consign-one'"),/USE_CONSIGNMENT_FINANCE/);
 await assert.rejects(()=>db.exec("update customers set cash_work_order='{\"sellingPrice\":1}' where id='consign-customer'"),/CONSIGNMENT_HISTORY_LOCKED/);
 const rest=await evidence(customerPay,'payment');const received=await call('uc_company_bank_receipt','d','record',{paymentId:customerPay,amountCents:5000000,receiptDocumentId:rest,...bankData(),requestId:req()});assert.equal(received.car.money_received,true);
 const makeCase=async(id,{terms='profit_split',price=45000,lender=0,loan=null,booking=0,purchase=50000}={})=>{
  await db.query("insert into cars(id,make,model,colour,status,purchase_price,settlement_amount,settlement_recipient,consignment,waive_commission) values($1,'Toyota','Vios','White','delivered',$2,$3,'Lender',$4,true)",[id,purchase,lender,{terms,splitPercent:57.25,fixedAmount:purchase,dealer:'Dealer'}]);
  const wo={sellingPrice:price,bookingFee:booking,...(loan!==null?{loanAmount:loan}:{})};
  await db.query('insert into customers(id,name,interested_car_id,cash_work_order,loan_work_order) values($1,$2,$3,$4,$5)',[id+'-buyer','Buyer',id,loan===null?wo:null,loan!==null?wo:null]);
  const pv=(await cf('preview_open',{carId:id})).preview;const opened=await cf('open',{carId:id,expectedRevision:pv.sourceRevision,requestId:req()});
  const doc=await cf('proof_prepare',{carId:id,fileName:'agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[doc.path]);await cf('proof_confirm',{documentId:doc.documentId});return opened;
 };
 const approve=async id=>{const rv=(await cf('snapshot',{carId:id})).review;assert.ok(rv);const data={carId:id,expectedRevision:rv.sourceRevision,costsConfirmed:true,requestId:req()};const a=await cf('approve',data);assert.equal((await cf('approve',data)).case.approved_at,a.case.approved_at);return a;};
 const loss=await makeCase('loss-case',{lender:10000});const lossClosed=await approve('loss-case');assert.equal(lossClosed.case.settlement.companyResultCents,0);assert.equal(lossClosed.case.settlement.dealerLossCents,500000);assert.equal(lossClosed.case.settlement.dealerPayableCents,3500000);
 const lp=loss.case.lender_payment_id;await evidence(lp,'invoice');const lpr=await evidence(lp,'payment');await call('uc_company_bank_money','d','record',{...bankData(),allocations:[{paymentId:lp,amountCents:500000,documentId:lpr}],requestId:req()});assert.equal((await cf('snapshot',{carId:'loss-case'})).payments.find(p=>p.id===lp).bank_paid_cents,500000);
 await makeCase('fixed-case',{terms:'fixed_amount',lender:10000});const fixed=await approve('fixed-case');assert.equal(fixed.case.settlement.dealerPayableCents,4000000);assert.equal(fixed.case.settlement.companyResultCents,-500000);assert.equal(fixed.case.settlement.dealerLossCents,0);
 // Loss beyond capital is a receivable from this dealer, not a hidden company loss.
 await makeCase('debt-case',{price:5000});await db.exec("insert into repairs(id,car_id,status,actual_cost,total_cost) values('debt-repair','debt-case','done',10000,10000);insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name,repair_job_id) values('debt-bill','debt-case','repair','pending',10000,'workshop','workshop','Workshop','debt-repair')");await evidence('debt-bill','invoice');
 const debt=await approve('debt-case');assert.equal(debt.case.settlement.dealerPayableCents,0);assert.equal(debt.case.settlement.companyResultCents,0);assert.equal(debt.case.settlement.dealerOwesCompanyCents,500000);
 const recovery=debt.case.recovery_payment_id,dp=await evidence(recovery,'payment');const rb={paymentId:recovery,amountCents:250000,receiptDocumentId:dp,...bankData(),requestId:req()};const rc=await call('uc_company_bank_receipt','d','record',rb);assert.equal(rc.payments[0].bank_paid_cents,250000);assert.equal((await call('uc_company_bank_receipt','d','record',rb)).receiptId,rc.receiptId);
 const dp2=await evidence(recovery,'payment');await call('uc_company_bank_receipt','d','record',{paymentId:recovery,amountCents:250000,receiptDocumentId:dp2,...bankData(),requestId:req()});assert.equal((await cf('snapshot',{carId:'debt-case'})).payments.find(p=>p.id===recovery).status,'transferred');
 // Bank-loan excess stays refundable; the booking is still uncollected until proved.
 const over=await makeCase('overloan-case',{price:60000,loan:70000,booking:10000});assert.equal(over.case.loan_cents,5000000);assert.equal(over.payments.find(p=>p.id===over.case.customer_payment_id).amount,10000);
 const op=await evidence(over.case.loan_payment_id,'payment');const overReceipt=await call('uc_company_bank_receipt','d','record',{paymentId:over.case.loan_payment_id,amountCents:7000000,excessCents:2000000,customerId:'overloan-case-buyer',receiptDocumentId:op,...bankData(),requestId:req()});assert.equal(overReceipt.car.money_received,false);assert.ok(overReceipt.payments.some(p=>p.type==='customer_refund'&&p.amount===20000));
 const bookProof=await evidence(over.case.customer_payment_id,'payment');assert.equal((await call('uc_company_bank_receipt','d','record',{paymentId:over.case.customer_payment_id,amountCents:1000000,receiptDocumentId:bookProof,...bankData(),requestId:req()})).car.money_received,true);
 const overApproved=await approve('overloan-case');assert.equal(overApproved.case.settlement.netProfitCents,1000000);
 // Withheld cost clears its existing AP without a second expense or bank outflow.
 const wh=await makeCase('withheld-case',{price:10000,purchase:5000});await db.exec("insert into repairs(id,car_id,status,actual_cost,total_cost) values('wh-repair','withheld-case','done',1000,1000);insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name,repair_job_id) values('wh-bill','withheld-case','repair','pending',1000,'workshop','w','Workshop','wh-repair');insert into journal_entries(id,date,description,source_type,source_id,car_id,lines) values('wh-accrual',current_date,'Repair','repair','wh-bill','withheld-case','[{\"accountId\":\"acct-inv-own\",\"debit\":1000,\"credit\":0},{\"accountId\":\"acct-ap\",\"debit\":0,\"credit\":1000}]')");await evidence('wh-bill','invoice');const wd=await evidence('wh-bill','payment'),wr=await evidence(wh.case.customer_payment_id,'payment');const moveCount=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);
 await call('uc_company_bank_receipt','d','record',{paymentId:wh.case.customer_payment_id,amountCents:900000,receiptDocumentId:wr,withheldBills:[{paymentId:'wh-bill',amountCents:100000,documentId:wd}],...bankData(),requestId:req()});assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),moveCount+1);const whClose=await approve('withheld-case');assert.equal(whClose.case.settlement.costCents,100000);assert.equal(whClose.payments.find(p=>p.id==='wh-bill').status,'transferred');
 assert.equal(Number((await db.query("select sum((l->>'debit')::numeric-(l->>'credit')::numeric) amount from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='withheld-case' and l->>'accountId'='acct-inv-own'")).rows[0].amount),0);
 assert.equal((await db.query("select count(*) n from journal_entries j where (select sum((l->>'debit')::numeric-(l->>'credit')::numeric) from jsonb_array_elements(j.lines) l)<>0")).rows[0].n,0);

 // A trade-in pays part of the invoice: the customer owes the rest, the dealer is still settled on the full invoice.
 const tradeCase=async(id,wo,{incoming=true}={})=>{
  await db.query("insert into cars(id,make,model,colour,status,purchase_price,settlement_amount,consignment,waive_commission) values($1,'Honda','City','White','delivered',50000,0,$2,true)",[id,{terms:'profit_split',splitPercent:30,dealer:'Dealer'}]);
  await db.query('insert into customers(id,name,interested_car_id,cash_work_order) values($1,$2,$3,$4)',[id+'-buyer','Buyer',id,wo]);
  if(incoming)await db.query("insert into cars(id,make,model,status,purchase_price,settlement_amount,trade_in_source_car_id) values($1,'Perodua','Myvi','coming_soon',$2,$3,$4)",[id+'-tradein',wo.tradeInPrice,wo.settlementFigure??0,id]);
 };
 await tradeCase('trade-case',{sellingPrice:70000,hasTradeIn:true,tradeInPrice:20000,settlementFigure:5000});
 const tpv=(await cf('preview_open',{carId:'trade-case'})).preview;assert.equal(tpv.tradeInCents,1500000);assert.equal(tpv.tradeInCarId,'trade-case-tradein');assert.equal(tpv.revenueCents,7000000);
 const topened=await cf('open',{carId:'trade-case',expectedRevision:tpv.sourceRevision,requestId:req()});
 assert.equal(topened.payments.find(p=>p.id===topened.case.customer_payment_id).amount,55000);assert.equal(topened.tradeIn.creditCents,1500000);assert.equal(topened.tradeIn.incomingCarId,'trade-case-tradein');
 const tj=(await db.query("select lines from journal_entries where id='uc:consign-open:trade-case'")).rows[0].lines;
 assert.ok(tj.some(l=>l.accountId==='acct-trade-in-clearing'&&Number(l.debit)===15000));assert.ok(tj.some(l=>l.accountId==='acct-ar'&&Number(l.credit)===15000));
 await assert.rejects(()=>db.exec("delete from uc_consignment_trade_ins where car_id='trade-case'"),/IMMUTABLE_HISTORY/);
 const tdoc=await cf('proof_prepare',{carId:'trade-case',fileName:'agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[tdoc.path]);await cf('proof_confirm',{documentId:tdoc.documentId});
 const tclosed=await approve('trade-case');assert.equal(tclosed.case.settlement.netProfitCents,2000000);assert.equal(tclosed.case.settlement.dealerPayableCents,5600000);
 const tcp=await evidence(topened.case.customer_payment_id,'payment');assert.equal((await call('uc_company_bank_receipt','d','record',{paymentId:topened.case.customer_payment_id,amountCents:5500000,receiptDocumentId:tcp,...bankData(),requestId:req()})).car.money_received,true);
 // With a bank loan the loan is capped so loan plus trade-in never exceed the invoice.
 await tradeCase('trade-loan',{sellingPrice:70000,loanAmount:60000,hasTradeIn:true,tradeInPrice:20000,settlementFigure:0});await db.exec("update customers set loan_work_order=cash_work_order,cash_work_order=null where id='trade-loan-buyer'");
 const tlp=(await cf('preview_open',{carId:'trade-loan'})).preview;assert.equal(tlp.loanCents,5000000);assert.equal(tlp.tradeInCents,2000000);
 await tradeCase('trade-swap',{sellingPrice:70000,hasTradeIn:true,tradeInMode:'swap',tradeInPrice:20000});await assert.rejects(()=>cf('preview_open',{carId:'trade-swap'}),/CONSIGNMENT_TRADE_IN_REVIEW_REQUIRED/);
 await tradeCase('trade-missing',{sellingPrice:70000,hasTradeIn:true,tradeInPrice:20000},{incoming:false});await assert.rejects(()=>cf('preview_open',{carId:'trade-missing'}),/TRADE_IN_CAR_REQUIRED/);
 await tradeCase('trade-over',{sellingPrice:10000,hasTradeIn:true,tradeInPrice:20000});await assert.rejects(()=>cf('preview_open',{carId:'trade-over'}),/TRADE_IN_CREDIT_EXCEEDS_SALE/);
 // Exercise the real database permissions, not only the API's role switch.
 await db.exec("insert into garage_building_staff(id,name,username,password,role,business_access,registration_status) values('sh','Shareholder','shareholder','discarded','shareholder','used_car','active')");
 for(const actor of ['a','sh']){
  const view=await call('uc_consignment_finance',actor,'snapshot',{carId:'consign-one'});assert.equal(view.case.car_id,'consign-one');assert.ok(view.payments.every(p=>!['salary','allowance','campaign_bonus'].includes(p.type)));
  await assert.rejects(()=>call('uc_consignment_finance',actor,'approve',{carId:'consign-one',expectedRevision:'a'.repeat(32),costsConfirmed:true,requestId:req()}),/NOT_ALLOWED/);
 }
 for(const actor of ['s','i','peer'])await assert.rejects(()=>call('uc_consignment_finance',actor,'snapshot',{carId:'consign-one'}),/NOT_ALLOWED/);
 await db.exec("update garage_building_staff set enabled=false where id='sh'");await assert.rejects(()=>call('uc_consignment_finance','sh','snapshot',{carId:'consign-one'}),/NOT_ALLOWED/);
 // Director-only terms correction preserves history, requires fresh agreement and posts no cash/journal.
 await makeCase('correction-case',{price:70000});const beforeCorrection=await cf('snapshot',{carId:'correction-case'});
 const correction={carId:'correction-case',expectedRevision:beforeCorrection.termsRevision,dealerBasisPoints:4000,reason:'Agreed dealer share was entered wrongly',requestId:req()};
 const journalBefore=Number((await db.query('select count(*) n from journal_entries')).rows[0].n),cashBefore=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);
 await assert.rejects(()=>call('uc_consignment_finance','a','correct_terms',correction),/NOT_ALLOWED/);
 await assert.rejects(()=>cf('correct_terms',{...correction,reason:'bad'}),/CORRECTION_REASON_REQUIRED/);
 const pendingAgreement=await cf('proof_prepare',{carId:'correction-case',fileName:'pending-agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[pendingAgreement.path]);
 await db.exec('BEGIN');await db.query("select set_config('autodream.consignment_write',txid_current()::text||':correction-case',true)");await assert.rejects(()=>db.exec("update uc_consignment_cases set dealer_basis_points=9000 where car_id='correction-case'"),/IMMUTABLE_HISTORY/);await db.exec('ROLLBACK');
 const corrected=await cf('correct_terms',correction);assert.equal(corrected.case.dealer_basis_points,4000);assert.equal(corrected.corrections.length,1);assert.equal(corrected.corrections[0].before_terms.dealerBasisPoints,5725);assert.equal(corrected.corrections[0].actorName,'Director');assert.equal(corrected.agreementReviewRequired,true);
 assert.equal((await cf('correct_terms',correction)).corrections.length,1);
 await assert.rejects(()=>cf('proof_confirm',{documentId:pendingAgreement.documentId}),/AGREEMENT_TERMS_CHANGED/);
 assert.equal(corrected.documents.every(d=>d.currentTerms===false),true);
 assert.equal(corrected.corrections[0].expected_revision,beforeCorrection.termsRevision);
 await assert.rejects(()=>cf('correct_terms',{...correction,reason:'Different retry payload'}),/REQUEST_CHANGED/);
 await assert.rejects(()=>cf('correct_terms',{...correction,requestId:req()}),/SOURCE_CHANGED/);
 await assert.rejects(()=>approve('correction-case'),/CONSIGNMENT_CONTRACT_REQUIRED/);
 const fresh=await cf('proof_prepare',{carId:'correction-case',fileName:'corrected-agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[fresh.path]);await cf('proof_confirm',{documentId:fresh.documentId});
 assert.equal(Number((await db.query('select count(*) n from journal_entries')).rows[0].n),journalBefore);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),cashBefore);
 const correctionClosed=await approve('correction-case');assert.equal(correctionClosed.case.settlement.dealerProfitCents,800000);
 await assert.rejects(()=>cf('correct_terms',{...correction,expectedRevision:correctionClosed.termsRevision,requestId:req()}),/CONSIGNMENT_APPROVED_CORRECTION_REQUIRED/);
 await assert.rejects(()=>db.exec("delete from uc_consignment_corrections where car_id='correction-case'"),/IMMUTABLE_HISTORY/);
 await makeCase('fixed-correction',{terms:'fixed_amount'});const fr=await cf('snapshot',{carId:'fixed-correction'});const fc=await cf('correct_terms',{carId:'fixed-correction',expectedRevision:fr.termsRevision,fixedAmountCents:4800000,reason:'Correct agreed fixed dealer amount',requestId:req()});assert.equal(fc.case.fixed_cents,4800000);assert.equal(fc.car.consignment.fixedAmount,48000);assert.equal(fc.review.companyResultCents,-300000);
 // Unpaid repair correction preserves source snapshots and changes AP by the difference only.
 await makeCase('bill-correction',{price:70000});await db.exec("insert into repairs(id,car_id,status,actual_cost,total_cost) values('bc-repair','bill-correction','done',3500,3500);insert into payments(id,car_id,type,status,amount,recipient_name,repair_job_id) values('bc-bill','bill-correction','repair','pending',3500,'Workshop','bc-repair')");
 const bcInvoice=await evidence('bc-bill','invoice');let br=await cf('snapshot',{carId:'bill-correction'});
 const billBody={carId:'bill-correction',paymentId:'bc-bill',amountCents:400000,invoiceDocumentId:bcInvoice,reason:'Correct amount using supplier invoice',expectedRevision:br.billRevision,requestId:req()};
 await assert.rejects(()=>call('uc_consignment_finance','a','correct_bill',billBody),/NOT_ALLOWED/);
 const billCashBefore=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);
 const bc=await cf('correct_bill',billBody);assert.equal(bc.payments.find(p=>p.id==='bc-bill').amount,4000);assert.equal(bc.review.costCents,400000);assert.equal(bc.billCorrections[0].before_payment.amount,3500);assert.equal(bc.billCorrections[0].before_source.actual_cost,3500);assert.equal(bc.billCorrections[0].after_source.actual_cost,4000);assert.equal(bc.journals.length,0);assert.equal((await cf('correct_bill',billBody)).billCorrections.length,1);
 await assert.rejects(()=>cf('correct_bill',{...billBody,amountCents:1}),/REQUEST_CHANGED/);
 await db.exec("insert into journal_entries(id,date,description,source_type,source_id,car_id,lines) values('bc-accrual',current_date,'Repair','repair','bc-bill','bill-correction','[{\"accountId\":\"acct-inv-own\",\"debit\":4000,\"credit\":0},{\"accountId\":\"acct-ap\",\"debit\":0,\"credit\":4000}]')");
 await assert.rejects(()=>db.exec("update payments set repair_job_id=null where id='bc-bill'"),/USE_CONSIGNMENT_BILL_CORRECTION/);await assert.rejects(()=>db.exec("update repairs set actual_cost=1 where id='bc-repair'"),/USE_CONSIGNMENT_BILL_CORRECTION/);
 const bcInvoice2=await evidence('bc-bill','invoice');br=await cf('snapshot',{carId:'bill-correction'});const bc2=await cf('correct_bill',{...billBody,invoiceDocumentId:bcInvoice2,amountCents:300000,expectedRevision:br.billRevision,requestId:req()});assert.equal(bc2.journals.length,1);assert.equal(bc2.review.costCents,300000);assert.equal(bc2.billCorrections.length,2);assert.equal(bc2.journals[0].created_by,'d');const bcReplay=await cf('correct_bill',{...billBody,invoiceDocumentId:bcInvoice2,amountCents:300000,expectedRevision:br.billRevision,requestId:bc2.billCorrections[1].request_id});assert.equal(bcReplay.journals[0].id,bc2.journals[0].id);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),billCashBefore);assert.equal(bc2.repairs.find(r=>r.id==='bc-repair').actual_cost,3000);
 const bcProof=await evidence('bc-bill','payment');await call('uc_company_bank_money','d','record',{...bankData(),allocations:[{paymentId:'bc-bill',amountCents:10000,documentId:bcProof}],requestId:req()});br=await cf('snapshot',{carId:'bill-correction'});await assert.rejects(()=>cf('correct_bill',{...billBody,amountCents:200000,expectedRevision:br.billRevision,requestId:req()}),/PAID_BILL_ADJUSTMENT_REQUIRED/);
 assert.equal((await approve('bill-correction')).case.settlement.costCents,300000);const bcBalanceProof=await evidence('bc-bill','payment');const bcFullyPaid=await call('uc_company_bank_money','d','record',{...bankData(),allocations:[{paymentId:'bc-bill',amountCents:290000,documentId:bcBalanceProof}],requestId:req()});assert.equal(bcFullyPaid.payments.find(p=>p.id==='bc-bill').status,'transferred');assert.equal(bcFullyPaid.payments.find(p=>p.id==='bc-bill').bank_paid_cents,300000);
 await assert.rejects(()=>db.exec("delete from uc_consignment_bill_corrections where payment_id='bc-bill'"),/IMMUTABLE_HISTORY/);
 await makeCase('misc-correction',{price:70000});await db.exec("update cars set misc_costs='[{\"id\":\"misc-item\",\"amount\":200}]' where id='misc-correction';insert into payments(id,car_id,type,status,amount,recipient_name,misc_cost_id) values('mc-bill','misc-correction','misc_cost','pending',200,'Petrol','misc-item')");const mi=await evidence('mc-bill','invoice');const mr=await cf('snapshot',{carId:'misc-correction'});const mc=await cf('correct_bill',{carId:'misc-correction',paymentId:'mc-bill',amountCents:25000,invoiceDocumentId:mi,reason:'Correct petrol invoice amount',expectedRevision:mr.billRevision,requestId:req()});assert.equal(mc.review.costCents,25000);assert.equal(mc.car.misc_costs[0].amount,250);
 await assert.rejects(()=>db.exec("update payments set misc_cost_id=null where id='mc-bill'"),/USE_CONSIGNMENT_BILL_CORRECTION/);await assert.rejects(()=>db.exec("update cars set misc_costs='[]' where id='misc-correction'"),/USE_CONSIGNMENT_BILL_CORRECTION/);
 const mcReceipt=await evidence('mc-bill','payment'),mcNow=await cf('snapshot',{carId:'misc-correction'});await assert.rejects(()=>cf('correct_bill',{carId:'misc-correction',paymentId:'mc-bill',amountCents:20000,invoiceDocumentId:mi,reason:'Payment evidence already exists',expectedRevision:mcNow.billRevision,requestId:req()}),/PAID_BILL_ADJUSTMENT_REQUIRED/);
 assert.equal((await db.query("select count(*) n from journal_entries j where (select sum((l->>'debit')::numeric-(l->>'credit')::numeric) from jsonb_array_elements(j.lines) l)<>0")).rows[0].n,0);
 // Legacy purchase postings must be reviewed instead of accruing the car twice.
 // Approved beneficiaries and per-bill ceilings cannot borrow another bill's AP.
 await assert.rejects(()=>db.query("update payments set account_number='attacker' where id=$1",[dealerPay]),/CONSIGNMENT_HISTORY_LOCKED|BANK_PAYMENT_IMMUTABLE/);
 assert.equal(Number((await db.query('select uc_consignment_bill_limit($1) cents',[dealerPay])).rows[0].cents),5495000);
 await assert.rejects(()=>db.exec("insert into journal_entries(id,date,description,source_type,source_id,lines) values('fake-paid',current_date,'Fake bank payment','consignment_payout_paid','"+dealerPay+"','[]')"),/USE_CONSIGNMENT_FINANCE|BANK_PAYMENT/);
 // An ambiguous beneficiary is refused before any case or money is recorded.
 await db.exec("insert into dealers values('duplicate','dealer','Bank','987','Duplicate')");
 await db.exec("insert into cars(id,make,model,colour,status,purchase_price,consignment,waive_commission) values('ambiguous-case','Toyota','Vios','White','delivered',5000,'{\"terms\":\"profit_split\",\"splitPercent\":30,\"dealer\":\"Dealer\"}',true);insert into customers(id,name,interested_car_id,cash_work_order) values('ambiguous-buyer','Buyer','ambiguous-case','{\"sellingPrice\":10000}')");
 await assert.rejects(()=>cf('preview_open',{carId:'ambiguous-case'}),/DEALER_PROFILE_REVIEW_REQUIRED/);
 await db.exec("delete from dealers where id='duplicate'");
 await db.exec("insert into journal_entries(id,date,description,source_type,source_id,car_id,lines) values('legacy-consign-purchase',current_date,'Legacy purchase','car_purchased','ambiguous-case','ambiguous-case','[]')");
 const oldPreview=(await cf('preview_open',{carId:'ambiguous-case'})).preview;
 await assert.rejects(()=>cf('open',{carId:'ambiguous-case',expectedRevision:oldPreview.sourceRevision,requestId:req()}),/CONSIGNMENT_HISTORY_REVIEW_REQUIRED/);
 assert.equal((await db.query("select has_function_privilege('anon','uc_consignment_finance(text,text,jsonb)','execute') allowed")).rows[0].allowed,false);
 // Approved dealer amendment cancels only old obligations, preserving actual cash.
 const amendAgreement=async(carId,basis)=>{const doc=await cf('proof_prepare',{carId,amendmentTerms:{dealerBasisPoints:basis},fileName:'amended-agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[doc.path]);await cf('proof_confirm',{documentId:doc.documentId});return doc.documentId;};
 const amendedDoc=await amendAgreement('consign-one',2000);let amendment={carId:'consign-one',dealerBasisPoints:2000,agreementDocumentId:amendedDoc,reason:'Dealer agreed revised twenty percent share'};let amendmentPreview=(await cf('preview_adjustment',amendment)).preview;assert.equal(amendmentPreview.payableCents,4330000);assert.equal(amendmentPreview.receivableCents,0);const amendBody={...amendment,expectedRevision:amendmentPreview.sourceRevision,requestId:req()};const actualBeforeAmend=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);
 await assert.rejects(()=>call('uc_consignment_finance','a','adjust_settlement',amendBody),/NOT_ALLOWED/);
 await assert.rejects(()=>cf('adjust_settlement',{...amendBody,dealerBasisPoints:500}),/NEW_SETTLEMENT_AGREEMENT_REQUIRED/);
 const amended=await cf('adjust_settlement',amendBody);assert.equal(amended.case.settlement.dealerBalanceCents,5330000);assert.equal(amended.case.settlement.companyResultCents,1320000);assert.equal(amended.originalSettlement.dealerBalanceCents,5495000);assert.equal(amended.payments.find(p=>p.id===dealerPay).amount,54950);assert.equal(amended.payments.find(p=>p.id===dealerPay).bank_paid_cents,1000000);assert.equal(amended.payments.find(p=>p.id===dealerPay).obligation_replaced,true);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),actualBeforeAmend);assert.equal((await cf('adjust_settlement',amendBody)).settlementAdjustments.length,1);
 const revisedPay=amended.payments.find(p=>p.type==='consignment_payout'&&!p.obligation_replaced);assert.equal(revisedPay.amount,43300);await assert.rejects(()=>db.query("update payments set account_number='wrong' where id=$1",[revisedPay.id]),/IMMUTABLE_DEALER_BANK/);await evidence(revisedPay.id,'invoice');const revisedProof=await evidence(revisedPay.id,'payment');await call('uc_company_bank_money','d','record',{...bankData(),allocations:[{paymentId:revisedPay.id,amountCents:4330000,documentId:revisedProof}],requestId:req()});
 amendment={carId:'consign-one',dealerBasisPoints:500,agreementDocumentId:await amendAgreement('consign-one',500),reason:'Dealer accepted a five percent share'};amendmentPreview=(await cf('preview_adjustment',amendment)).preview;assert.equal(amendmentPreview.receivableCents,247500);const amended2=await cf('adjust_settlement',{...amendment,expectedRevision:amendmentPreview.sourceRevision,requestId:req()});assert.equal(amended2.case.settlement.companyResultCents,1567500);const dealerRefund=amended2.payments.find(p=>p.type==='consignment_collection'&&!p.obligation_replaced);assert.equal(dealerRefund.amount,2475);const refundProof=await evidence(dealerRefund.id,'payment');const refunded=await call('uc_company_bank_receipt','d','record',{paymentId:dealerRefund.id,amountCents:247500,receiptDocumentId:refundProof,...bankData(),requestId:req()});assert.equal(refunded.payments.find(p=>p.id===dealerRefund.id).bank_paid_cents,247500);
 await assert.rejects(()=>db.exec("update payments set obligation_replaced=false where id='"+dealerPay+"'"),/USE_SETTLEMENT_ADJUSTMENT|BANK_PAYMENT_IMMUTABLE/);
 const caseBalance=async account=>Number((await db.query("select coalesce(sum(((l->>'debit')::numeric-(l->>'credit')::numeric)*100),0) cents from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='consign-one' and l->>'accountId'=$1",[account])).rows[0].cents);
 assert.equal(await caseBalance('acct-consignor-ar'),0);assert.equal(await caseBalance('acct-ap'),-350000);assert.equal(await caseBalance('acct-rev-consign'),-1567500);assert.equal(await caseBalance('acct-exp-consign-loss'),0);
 assert.equal((await db.query("select count(*) n from journal_entries j where (select sum((l->>'debit')::numeric-(l->>'credit')::numeric) from jsonb_array_elements(j.lines) l)<>0")).rows[0].n,0);
 // A paid supplier credit note creates a receivable, never a fictional refund.
 const creditInvoice=await evidence('bc-bill','invoice');const supplierBody={carId:'bill-correction',paymentId:'bc-bill',amountCents:250000,invoiceDocumentId:creditInvoice,reason:'Supplier issued corrected final bill'};await assert.rejects(()=>cf('preview_bill_adjustment',{...supplierBody,invoiceDocumentId:bcInvoice2}),/SUPPLIER_INVOICE_REQUIRED/);let supplierPreview=(await cf('preview_bill_adjustment',supplierBody)).preview;assert.equal(supplierPreview.supplier.receivableCents,50000);assert.equal(supplierPreview.after.costCents,250000);const supplierCashBefore=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);const supplierReq={...supplierBody,expectedRevision:supplierPreview.sourceRevision,requestId:req()};const supplierAdjusted=await cf('adjust_approved_bill',supplierReq);assert.equal(supplierAdjusted.case.settlement.costCents,250000);assert.equal(supplierAdjusted.payments.find(p=>p.id==='bc-bill').amount,3000);assert.equal(supplierAdjusted.payments.find(p=>p.id==='bc-bill').bank_paid_cents,300000);assert.equal(supplierAdjusted.repairs.find(r=>r.id==='bc-repair').actual_cost,2500);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),supplierCashBefore);assert.equal((await cf('adjust_approved_bill',supplierReq)).settlementAdjustments.length,1);
 const supplierRefund=supplierAdjusted.payments.find(p=>p.type==='supplier_credit_collection'&&!p.obligation_replaced);assert.equal(supplierRefund.amount,500);const supplierRefundProof=await evidence(supplierRefund.id,'payment');await call('uc_company_bank_receipt','d','record',{paymentId:supplierRefund.id,amountCents:50000,receiptDocumentId:supplierRefundProof,...bankData(),requestId:req()});
 const extraInvoice=await evidence('bc-bill','invoice');const extraBody={...supplierBody,amountCents:400000,invoiceDocumentId:extraInvoice,reason:'Supplier approved additional repair cost'};supplierPreview=(await cf('preview_bill_adjustment',extraBody)).preview;assert.equal(supplierPreview.supplier.payableCents,150000);const extraAdjusted=await cf('adjust_approved_bill',{...extraBody,expectedRevision:supplierPreview.sourceRevision,requestId:req()});const revisedDealerForCost=extraAdjusted.payments.find(p=>p.type==='consignment_payout'&&!p.obligation_replaced);assert.equal((await call('uc_company_evidence','d','list',{paymentId:revisedDealerForCost.id})).invoiceConfirmed,false);const supplierPay=extraAdjusted.payments.find(p=>p.type==='repair'&&!p.obligation_replaced);assert.equal(supplierPay.amount,1500);assert.equal(extraAdjusted.repairs.find(r=>r.id==='bc-repair').actual_cost,4000);assert.equal((await call('uc_company_evidence','d','list',{paymentId:supplierPay.id})).invoiceConfirmed,true);const supplierPayProof=await evidence(supplierPay.id,'payment');await call('uc_company_bank_money','d','record',{...bankData(),allocations:[{paymentId:supplierPay.id,amountCents:150000,documentId:supplierPayProof}],requestId:req()});
 assert.equal(extraAdjusted.case.settlement.companyResultCents,684000);assert.equal(extraAdjusted.case.settlement.dealerBalanceCents,5916000);
 assert.equal(Number((await db.query("select coalesce(sum(((l->>'debit')::numeric-(l->>'credit')::numeric)*100),0) cents from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='bill-correction' and l->>'accountId'='acct-supplier-credit'")).rows[0].cents),0);
 assert.equal((await db.query("select bool_and(not has_function_privilege('anon',p.oid,'execute') and not has_function_privilege('authenticated',p.oid,'execute')) locked from pg_proc p where p.pronamespace='public'::regnamespace and p.proname like 'uc_outgoing%'")).rows[0].locked,true);
 assert.equal((await db.query("select has_table_privilege('anon','uc_outgoing_sales','select') or has_table_privilege('service_role','uc_outgoing_cost_reviews','update') exposed")).rows[0].exposed,false);
 // Newly registered company stock can be sent to a dealer without unlocking ownership.
 const newOutgoing=(await db.query('select uc_register_company_car($1,$2) result',['d',{car:{id:'new-outgoing-stock',make:'Toyota',model:'Vios',colour:'White',purchase_price:50000,status:'available'},sellerName:'Original Seller',lenderCents:1000000,lenderName:'Original Lender',requestId:req()}])).rows[0].result;await assert.rejects(()=>db.exec(`update cars set outgoing_consignment='{"terms":"fixed_amount","fixedAmount":60000,"dealer":"Dealer"}' where id='new-outgoing-stock'`),/COMPANY_PURCHASE_LOCKED/);
 const sending={carId:'new-outgoing-stock',dealer:'Dealer',amountCents:6000000,soldOn:day};await assert.rejects(()=>call('uc_outgoing_send','a','prepare_send',sending),/NOT_ALLOWED/);const sendingReview=await call('uc_outgoing_send','d','prepare_send',sending),sendBody={...sending,expectedRevision:sendingReview.sourceRevision,requestId:req()};const sendBankCount=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);const sent=await call('uc_outgoing_send','d','send',sendBody);assert.equal(sent.car.status,'delivered');assert.equal(sent.car.company_purchase_recorded,true);assert.equal(sent.car.purchase_price,50000);assert.equal(sent.payments.length,1);assert.equal((await call('uc_outgoing_send','d','send',sendBody)).paymentId,sent.paymentId);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),sendBankCount);await assert.rejects(()=>call('uc_outgoing_send','d','send',{...sendBody,amountCents:6100000}),/REQUEST_CHANGED/);await assert.rejects(()=>db.exec("update cars set purchase_price=1 where id='new-outgoing-stock'"),/COMPANY_PURCHASE_LOCKED/);
 await assert.rejects(()=>db.exec(`insert into customers(id,name,interested_car_id,cash_work_order) values('stale-retail','Retail buyer','new-outgoing-stock','{"sellingPrice":70000}')`),/OUTGOING_CUSTOMER_REVIEW_REQUIRED/);await assert.rejects(()=>db.exec(`update cars set final_deal='{"dealPrice":70000,"bank":"Cash"}' where id='new-outgoing-stock'`),/OUTGOING_HISTORY_LOCKED/);
 const lenderBill=newOutgoing.payments.find(p=>p.id.startsWith('company-purchase-lender:'));await evidence(lenderBill.id,'invoice');const lenderProof=await evidence(lenderBill.id,'payment');await call('uc_company_bank_money','d','record',{...bankData(),allocations:[{paymentId:lenderBill.id,amountCents:1000000,documentId:lenderProof}],requestId:req()});
 // Outgoing fixed collections: approval is noncash and profit remains in review clearing.
 await db.exec(`insert into cars(id,make,model,status,purchase_price,outgoing_consignment) values('outgoing-fixed','Toyota','Vios','delivered',50000,'{"terms":"fixed_amount","fixedAmount":70000,"dealer":"Dealer"}');insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name) values('outgoing-fixed-collection','outgoing-fixed','consignment_collection','pending',70000,'dealer','dealer','Dealer')`);
 const outgoingCall=(actor,action,data)=>call('uc_outgoing_collection',actor,action,data);const outData={paymentId:'outgoing-fixed-collection'};let outReview=await outgoingCall('d','review',outData);assert.equal(outReview.invoiceReady,false);await assert.rejects(()=>outgoingCall('a','review',outData),/NOT_ALLOWED/);
 await assert.rejects(()=>outgoingCall('d','approve',{...outData,expectedRevision:outReview.sourceRevision,reviewConfirmed:true,requestId:req()}),/DEALER_STATEMENT_REQUIRED/);
 const unapprovedReceipt=await evidence(outData.paymentId,'payment');await assert.rejects(()=>call('uc_company_bank_receipt','d','record',{...outData,amountCents:1000000,receiptDocumentId:unapprovedReceipt,...bankData(),requestId:req()}),/COLLECTION_WORKFLOW_REQUIRED/);
 const oldOutRevision=outReview.sourceRevision;await evidence(outData.paymentId,'invoice');await assert.rejects(()=>outgoingCall('d','approve',{...outData,expectedRevision:oldOutRevision,reviewConfirmed:true,requestId:req()}),/SOURCE_CHANGED/);outReview=await outgoingCall('d','review',outData);const outBody={...outData,expectedRevision:outReview.sourceRevision,reviewConfirmed:true,requestId:req()};const outMovementCount=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);const outgoingApproved=await outgoingCall('d','approve',outBody);assert.equal(outgoingApproved.costReviewPending,true);assert.equal((await outgoingCall('d','approve',outBody)).journals[0].id,outgoingApproved.journals[0].id);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),outMovementCount);
 await assert.rejects(()=>db.exec(`update cars set outgoing_consignment='{"terms":"fixed_amount","fixedAmount":1,"dealer":"Dealer"}' where id='outgoing-fixed'`),/OUTGOING_HISTORY_LOCKED/);
 for(const amountCents of [1000000,6000000]){const receipt=await evidence(outData.paymentId,'payment');const paid=await call('uc_company_bank_receipt','d','record',{...outData,amountCents,receiptDocumentId:receipt,...bankData(),requestId:req()});assert.equal(paid.car.money_received,amountCents===6000000);}
 assert.equal(Number((await db.query("select uc_company_paid_cents('outgoing-fixed-collection') cents")).rows[0].cents),7000000);assert.equal((await db.query("select status from payments where id='outgoing-fixed-collection'")).rows[0].status,'transferred');assert.equal(Number((await db.query("select sum(((l->>'debit')::numeric-(l->>'credit')::numeric)*100) cents from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='outgoing-fixed' and l->>'accountId'='acct-consignor-ar'")).rows[0].cents),0);
 const purchaseInvoice=await evidence(outData.paymentId,'invoice');const outgoingCostPlan=await outgoingCall('d','review_costs',outData);assert.equal(outgoingCostPlan.missingPurchaseCents,5000000);assert.equal(outgoingCostPlan.netProfitCents,2000000);const closeBody={...outData,expectedRevision:outgoingCostPlan.sourceRevision,purchaseInvoiceId:purchaseInvoice,reviewConfirmed:true,requestId:req()};await assert.rejects(()=>outgoingCall('d','close_costs',closeBody),/PURCHASE_HISTORY_ACKNOWLEDGEMENT_REQUIRED/);const cashBeforeClose=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);const closedOutgoing=await outgoingCall('d','close_costs',{...closeBody,missingPurchaseAcknowledged:true});assert.equal(closedOutgoing.costReviewPending,false);assert.equal((await outgoingCall('d','close_costs',{...closeBody,missingPurchaseAcknowledged:true})).journals[0].id,closedOutgoing.journals[0].id);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),cashBeforeClose);assert.equal((await outgoingCall('d','review',outData)).costReviewPending,false);
 const outgoingAccount=async account=>Number((await db.query("select coalesce(sum(((l->>'debit')::numeric-(l->>'credit')::numeric)*100),0) cents from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='outgoing-fixed' and l->>'accountId'=$1",[account])).rows[0].cents);assert.equal(await outgoingAccount('acct-inv-own'),0);assert.equal(await outgoingAccount('acct-outgoing-sale-review'),0);assert.equal(await outgoingAccount('acct-cogs-own'),5000000);assert.equal(await outgoingAccount('acct-opening-review'),-5000000);assert.equal(await outgoingAccount('acct-rev-car-sales'),-7000000);
 await assert.rejects(()=>db.exec("update cars set purchase_price=1 where id='outgoing-fixed'"),/OUTGOING_COST_ADJUSTMENT_REQUIRED/);await assert.rejects(()=>db.exec("insert into repairs(id,car_id,status,total_cost) values('late-outgoing','outgoing-fixed','done',100)"),/OUTGOING_COST_ADJUSTMENT_REQUIRED/);
 await db.exec(`insert into cars(id,make,model,status,purchase_price,outgoing_consignment) values('outgoing-booked','Toyota','Vios','delivered',50000,'{"terms":"fixed_amount","fixedAmount":60000,"dealer":"Dealer"}');insert into repairs(id,car_id,status,total_cost,actual_cost) values('outgoing-booked-repair','outgoing-booked','done',3500,3500);insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name,repair_job_id) values('outgoing-booked-collection','outgoing-booked','consignment_collection','pending',60000,'dealer','dealer','Dealer',null),('outgoing-booked-bill','outgoing-booked','repair','pending',3500,'workshop','workshop','Workshop','outgoing-booked-repair');insert into journal_entries(id,date,description,source_type,source_id,car_id,lines) values('outgoing-opening-stock',current_date,'Opening stock already recorded','opening_stock_review','outgoing-booked','outgoing-booked','[{"accountId":"acct-inv-own","debit":50000,"credit":0},{"accountId":"acct-opening-review","debit":0,"credit":50000}]'),('outgoing-repair-stock',current_date,'Repair stock cost','repair','outgoing-booked-bill','outgoing-booked','[{"accountId":"acct-inv-own","debit":3500,"credit":0},{"accountId":"acct-ap","debit":0,"credit":3500}]')`);
 const bookedData={paymentId:'outgoing-booked-collection'};const bookedInvoice=await evidence(bookedData.paymentId,'invoice');await evidence('outgoing-booked-bill','invoice');let bookedPlan=await outgoingCall('d','review',bookedData);await outgoingCall('d','approve',{...bookedData,expectedRevision:bookedPlan.sourceRevision,reviewConfirmed:true,requestId:req()});await db.exec(`update cars set intake_commission=2000 where id='outgoing-booked';insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name) values('bad-intake-one','outgoing-booked','intake_bonus','pending',1000,'user','s','Staff'),('bad-intake-two','outgoing-booked','intake_bonus','pending',1000,'user','s','Staff');insert into journal_entries(id,date,description,source_type,source_id,car_id,lines) values('bad-intake-accrual',current_date,'Bad duplicate source','intake_bonus','outgoing-booked','outgoing-booked','[{"accountId":"acct-exp-intake-bonus","debit":1000,"credit":0},{"accountId":"acct-ap","debit":0,"credit":1000}]')`);await assert.rejects(()=>outgoingCall('d','review_costs',bookedData),/CAR_BILLS_INCOMPLETE/);await db.exec("delete from journal_entries where id='bad-intake-accrual';delete from payments where id in ('bad-intake-one','bad-intake-two');update cars set intake_commission=null where id='outgoing-booked'");bookedPlan=await outgoingCall('d','review_costs',bookedData);assert.equal(bookedPlan.missingPurchaseCents,0);assert.equal(bookedPlan.carCostCents,350000);assert.equal(bookedPlan.netProfitCents,650000);await outgoingCall('d','close_costs',{...bookedData,expectedRevision:bookedPlan.sourceRevision,reviewConfirmed:true,purchaseInvoiceId:bookedInvoice,requestId:req()});const bookedReceipt=await evidence(bookedData.paymentId,'payment');await call('uc_company_bank_receipt','d','record',{...bookedData,amountCents:6000000,receiptDocumentId:bookedReceipt,...bankData(),requestId:req()});await assert.rejects(()=>db.exec("update repairs set actual_cost=1 where id='outgoing-booked-repair'"),/OUTGOING_COST_ADJUSTMENT_REQUIRED/);
 // Ordinary company panel fee: invoice/AP approval, partial payout and withheld balance.
 await db.exec("insert into cars(id,make,model,colour,status,purchase_price,panel_charge_amount,panel_dealer_id,waive_commission) values('ordinary-panel','Toyota','Vios','White','delivered',50000,500,'dealer',true);insert into customers(id,name,interested_car_id,cash_work_order) values('panel-buyer','Buyer','ordinary-panel','{\"sellingPrice\":70000}');insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name) values('ordinary-panel-bill','ordinary-panel','panel_charge','pending',500,'dealer','dealer','Dealer'),('ordinary-panel-customer','ordinary-panel','customer_collection','pending',70000,'customer','panel-buyer','Buyer');insert into journal_entries(id,date,description,source_type,source_id,car_id,lines) values('ordinary-panel-sale',current_date,'Sale','car_sold','ordinary-panel','ordinary-panel','[{\"accountId\":\"acct-ar\",\"debit\":70000,\"credit\":0},{\"accountId\":\"acct-rev-car-sales\",\"debit\":0,\"credit\":70000}]')");
 // Production stores dealer bank details in snake_case; earlier fixtures cover camelCase.
 await db.exec('alter table dealers rename column "bankName" to bank_name;alter table dealers rename column "bankAccountNumber" to bank_account_number;alter table dealers rename column "bankAccountHolder" to bank_account_holder');
 let panelReview=await call('uc_company_panel','d','review',{paymentId:'ordinary-panel-bill'});assert.equal(panelReview.invoiceReady,false);assert.equal(panelReview.bankName,'Bank');await assert.rejects(()=>call('uc_company_panel','a','review',{paymentId:'ordinary-panel-bill'}),/NOT_ALLOWED/);
 await evidence('ordinary-panel-bill','invoice');panelReview=await call('uc_company_panel','d','review',{paymentId:'ordinary-panel-bill'});const panelBody={paymentId:'ordinary-panel-bill',expectedRevision:panelReview.sourceRevision,requestId:req()};const panelApproved=await call('uc_company_panel','d','approve',panelBody);assert.equal(panelApproved.payments[0].panel_approved,true);assert.equal((await call('uc_company_panel','d','approve',panelBody)).journals[0].id,panelApproved.journals[0].id);
 await assert.rejects(()=>db.exec("update payments set account_number='wrong' where id='ordinary-panel-bill'"),/PANEL_BILL_ADJUSTMENT_REQUIRED/);
 const pp=await evidence('ordinary-panel-bill','payment');await call('uc_company_bank_money','d','record',{...bankData(),allocations:[{paymentId:'ordinary-panel-bill',amountCents:20000,documentId:pp}],requestId:req()});const wp=await evidence('ordinary-panel-bill','payment'),cp=await evidence('ordinary-panel-customer','payment');await call('uc_company_bank_receipt','d','record',{paymentId:'ordinary-panel-customer',amountCents:6970000,receiptDocumentId:cp,withheldBills:[{paymentId:'ordinary-panel-bill',amountCents:30000,documentId:wp}],...bankData(),requestId:req()});assert.equal((await db.query("select status from payments where id='ordinary-panel-bill'")).rows[0].status,'transferred');assert.equal(Number((await db.query("select uc_company_paid_cents('ordinary-panel-bill') cents")).rows[0].cents),50000);
 assert.equal(Number((await db.query("select coalesce(sum(((l->>'credit')::numeric-(l->>'debit')::numeric)*100),0) cents from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='ordinary-panel' and l->>'accountId'='acct-ap'")).rows[0].cents),0);
 // Money received: any car, only amount, date and bank. Slip can follow.
 const moneyIn=(actor,action,data)=>call('uc_money_received_action',actor,action,data);
 const position=async()=>Number((await db.query('select uc_registered_bank_position($1) cents',[bank.id])).rows[0].cents);
 const before=await position(),mrReq=req();
 await assert.rejects(()=>moneyIn('a','record',{carId:'consign-one',amountCents:5320000,receivedOn:day,bankAccountId:bank.id,requestId:req()}),/NOT_ALLOWED/);
 const got=(await moneyIn('d','record',{carId:'consign-one',amountCents:5320000,receivedOn:day,bankAccountId:bank.id,requestId:mrReq})).entry;
 assert.equal(got.state,'to_match');assert.equal(got.beforeOpening,false);assert.equal(got.hasSlip,false);assert.equal(await position(),before+5320000);
 assert.equal((await moneyIn('d','record',{carId:'consign-one',amountCents:5320000,receivedOn:day,bankAccountId:bank.id,requestId:mrReq})).entry.id,got.id);
 assert.equal(Number((await db.query("select coalesce(sum(((l->>'credit')::numeric-(l->>'debit')::numeric)*100),0) c from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where l->>'accountId'='acct-money-to-match'")).rows[0].c),5320000);
 const yesterday=(await db.query("select to_char((now() at time zone 'Asia/Kuala_Lumpur')::date-1,'YYYY-MM-DD') d")).rows[0].d;
 const early=(await moneyIn('d','record',{carId:'consign-one',amountCents:100000,receivedOn:yesterday,bankAccountId:bank.id,bankReference:'OCT-1',requestId:req()})).entry;
 assert.equal(early.beforeOpening,true);assert.equal(await position(),before+5320000);
 await assert.rejects(()=>moneyIn('d','record',{carId:'consign-one',amountCents:1,receivedOn:day,bankAccountId:bank.id,bankReference:'oct-1 ',requestId:req()}),/DUPLICATE_REFERENCE/);
 await assert.rejects(()=>moneyIn('d','record',{carId:'consign-one',amountCents:1,receivedOn:'2999-01-01',bankAccountId:bank.id,requestId:req()}),/INVALID_DATE/);
 const summary=(await moneyIn('a','summary',{})).cars['consign-one'];assert.equal(summary.amountCents,5420000);assert.equal(summary.noSlip,2);
 const slip=await moneyIn('a','slip_prepare',{id:got.id,fileName:'slip.png',mimeType:'image/png',sha256:'c'.repeat(64)});
 await assert.rejects(()=>moneyIn('a','slip_confirm',{id:got.id,path:slip.path}),/UPLOAD_MISSING/);
 await db.query("insert into storage.objects values('finance-evidence',$1)",[slip.path]);
 assert.equal((await moneyIn('a','slip_confirm',{id:got.id,path:slip.path,fileName:'slip.png'})).entry.hasSlip,true);
 await assert.rejects(()=>moneyIn('a','slip_prepare',{id:got.id,fileName:'x.png',mimeType:'image/png',sha256:'d'.repeat(64)}),/SLIP_ALREADY_SAVED/);
 await assert.rejects(()=>db.exec("update uc_money_received set amount_cents=1 where id='"+got.id+"'"),/IMMUTABLE_HISTORY/);
 await assert.rejects(()=>db.exec("delete from uc_money_received where id='"+got.id+"'"),/IMMUTABLE_HISTORY/);
 assert.equal((await moneyIn('a','list',{carId:'consign-one'})).entries.length,2);
 // Dashboard to-do: admin sends a duplicate bill back; the Director deletes or edits it there, even on an open consignment deal.
 const todo=(actor,action,data={})=>call('uc_doc_todo',actor,action,data);
 await makeCase('todo-car');
 await db.exec("insert into repairs(id,car_id,status,actual_cost,total_cost) values('todo-repair','todo-car','done',350,350);insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name,repair_job_id) values('todo-bill-a','todo-car','repair','pending',350,'workshop','workshop','Workshop','todo-repair'),('todo-bill-b','todo-car','repair','pending',350,'workshop','workshop','Workshop','todo-repair')");
 await assert.rejects(()=>db.exec("delete from payments where id='todo-bill-b'"),/CONSIGNMENT_HISTORY_LOCKED/);
 const adminList=await todo('a','list');assert.ok(adminList.items.some(x=>x.paymentId==='todo-bill-b'&&x.needInvoice));
 await assert.rejects(()=>todo('a','send_back',{paymentId:'todo-bill-b',reason:'x'}),/REASON_REQUIRED/);
 const dupBack=(await todo('a','send_back',{paymentId:'todo-bill-b',reason:'Duplicate of the RM 350 repair bill'})).entry;assert.equal(dupBack.state,'open');assert.equal(dupBack.carId,'todo-car');
 await assert.rejects(()=>todo('a','send_back',{paymentId:'todo-bill-b',reason:'Again please'}),/ALREADY_SENT_BACK/);
 await assert.rejects(()=>todo('a','delete_bill',{id:dupBack.id}),/NOT_ALLOWED/);
 assert.equal((await todo('d','list')).open.length,1);
 const deletedBack=(await todo('d','delete_bill',{id:dupBack.id,note:'Duplicate removed'})).entry;assert.equal(deletedBack.resolution,'deleted');
 assert.equal((await db.query("select count(*)::int n from payments where id='todo-bill-b'")).rows[0].n,0);
 assert.equal((await db.query("select current_setting('autodream.consignment_write',true) v")).rows[0].v,'');
 await assert.rejects(()=>todo('d','delete_bill',{id:dupBack.id}),/ALREADY_ANSWERED/);
 const wrongBack=(await todo('a','send_back',{paymentId:'todo-bill-a',reason:'Workshop invoice says RM 300'})).entry;
 assert.equal((await todo('d','edit_bill',{id:wrongBack.id,amountCents:30000})).entry.resolution,'edited');
 assert.equal(Number((await db.query("select amount from payments where id='todo-bill-a'")).rows[0].amount),300);
 assert.equal(Number((await db.query("select actual_cost from repairs where id='todo-repair'")).rows[0].actual_cost),300);
 const moneyBack=(await todo('a','send_back',{moneyId:got.id,reason:'Which car is this for?'})).entry;
 await assert.rejects(()=>todo('d','resolve',{id:moneyBack.id,resolution:'returned'}),/NOTE_REQUIRED/);
 await todo('d','resolve',{id:moneyBack.id,resolution:'returned',note:'It is the Ativa loan'});
 assert.ok((await todo('a','list')).answered.some(x=>x.id===moneyBack.id&&x.note==='It is the Ativa loan'));
 await evidence('todo-bill-a','invoice');const docBack=(await todo('a','send_back',{paymentId:'todo-bill-a',reason:'Check amount'})).entry;
 await assert.rejects(()=>todo('d','delete_bill',{id:docBack.id}),/BILL_HAS_DOCUMENTS/);
 await assert.rejects(()=>db.exec("update uc_doc_returns set reason='changed' where id='"+docBack.id+"'"),/IMMUTABLE_HISTORY/);
 // Active / Closed: open while anything is left, closed by itself when done.
 const cases=async()=>(await todo('a','cases')).cars;
 let todoCase=(await cases())['todo-car'];assert.equal(todoCase.state,'active');assert.ok(todoCase.missingDocs>0||todoCase.toPay>0);assert.equal(todoCase.dealerNotApproved,true);
 await db.exec("insert into cars(id,make,model,status,purchase_price) values('case-clean','Toyota','Vios','delivered',1000)");
 assert.equal((await cases())['case-clean'].state,'closed');
 await db.exec("insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name) values('case-loan','case-clean','loan_disbursement','pending',500,'customer','case-clean','Bank')");
 let clean=(await cases())['case-clean'];assert.equal(clean.state,'active');assert.equal(clean.toCollectCents,50000);
 const caseMoney=(await moneyIn('d','record',{carId:'case-clean',amountCents:50000,receivedOn:day,bankAccountId:bank.id,requestId:req()})).entry;
 clean=(await cases())['case-clean'];assert.equal(clean.toCollectCents,0);assert.equal(clean.moneyNoSlip,1);assert.equal(clean.state,'active');
 const caseSlip=await moneyIn('a','slip_prepare',{id:caseMoney.id,fileName:'s.png',mimeType:'image/png',sha256:'e'.repeat(64)});await db.query("insert into storage.objects values('finance-evidence',$1)",[caseSlip.path]);await moneyIn('a','slip_confirm',{id:caseMoney.id,path:caseSlip.path});
 assert.equal((await cases())['case-clean'].state,'closed');
 await db.exec("insert into uc_investor_deals values('case-clean','draft')");assert.equal((await cases())['case-clean'].investorOpen,true);
 await assert.rejects(()=>call('uc_doc_todo','s','cases',{}),/NOT_ALLOWED/);
 // Bank loan through the panel: money in plus deductions covers the loan.
 await db.exec(`insert into cars(id,make,model,status,purchase_price,misc_costs) values('ded-car','Proton','Persona','delivered',20000,'[{"id":"ded-ins-misc","description":"Insurance","amount":802.87}]');
  insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name) values('ded-loan','ded-car','loan_disbursement','pending',24000,'customer','ded-car','Chailease');
  insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name,misc_cost_id) values('ded-ins','ded-car','misc_cost','pending',802.87,'merchant','lonpac','Lonpac','ded-ins-misc');
  insert into journal_entries(id,date,description,source_type,source_id,car_id,lines) values('ded-ins-cost',current_date,'Insurance','misc_cost','ded-ins','ded-car','[{"accountId":"acct-inv-own","debit":802.87,"credit":0},{"accountId":"acct-ap","debit":0,"credit":802.87}]')`);
 const matchCents=async()=>Number((await db.query("select coalesce(sum(((l->>'credit')::numeric-(l->>'debit')::numeric)*100),0) c from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where l->>'accountId'='acct-money-to-match'")).rows[0].c);
 const beforeMatch=await matchCents(),beforeBank=await position();
 const lines=[['Invoice service charge','panel_fee',60000],['Loan submission service charge','panel_fee',20000],['Chailease processing fees','bank_fee',54000],['Auto Life','insurance',31200],
  ['Car insurance','insurance',80287,'ded-ins'],['JPJ','jpj_road_tax',22000],['Road tax','jpj_road_tax',7200],['Runner fee','runner',3000]].map(([label,group,amountCents,paymentId])=>({label,group,amountCents,...(paymentId?{paymentId}:{})}));
 const dedReq=req(),dedBody={carId:'ded-car',amountCents:2122313,receivedOn:day,bankAccountId:bank.id,loanPaymentId:'ded-loan',deductions:lines,requestId:dedReq};
 await assert.rejects(()=>moneyIn('a','record',dedBody),/NOT_ALLOWED/);
 await assert.rejects(()=>moneyIn('d','record',{...dedBody,requestId:req(),deductions:[{label:'x',group:'nope',amountCents:1}]}),/INVALID/);
 await assert.rejects(()=>moneyIn('d','record',{...dedBody,requestId:req(),amountCents:2122314}),/PAYMENT_EXCEEDS_BALANCE/);
 const ded=(await moneyIn('d','record',dedBody)).entry;
 assert.equal(ded.deductionsCents,277687);assert.equal(ded.deductions.length,8);assert.equal(ded.loanPaymentId,'ded-loan');
 assert.equal((await moneyIn('d','record',dedBody)).entry.id,ded.id);
 await assert.rejects(()=>moneyIn('d','record',{...dedBody,deductions:lines.slice(1)}),/REQUEST_CHANGED/);
 assert.equal(await matchCents(),beforeMatch+2400000);assert.equal(await position(),beforeBank+2122313);
 assert.equal((await db.query("select status from payments where id='ded-ins'")).rows[0].status,'transferred');
 assert.equal((await db.query("select count(*)::int n from payments where car_id='ded-car' and type='misc_cost' and status='transferred'")).rows[0].n,8);
 assert.equal((await db.query("select jsonb_array_length(misc_costs) n from cars where id='ded-car'")).rows[0].n,8);
 assert.equal(Number((await db.query("select coalesce(sum(((l->>'credit')::numeric-(l->>'debit')::numeric)*100),0) c from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='ded-car' and l->>'accountId'='acct-ap'")).rows[0].c),0);
 let dedCase=(await cases())['ded-car'];assert.equal(dedCase.toCollectCents,0);assert.equal(dedCase.toPay,0);assert.equal(dedCase.missingDocs,0);assert.equal(dedCase.moneyNoSlip,1);
 assert.ok(!(await todo('a','list')).items.some(x=>x.carId==='ded-car'));
 await assert.rejects(()=>moneyIn('d','record',{...dedBody,requestId:req(),amountCents:1,deductions:[{label:'Extra',group:'other',amountCents:1}]}),/PAYMENT_EXCEEDS_BALANCE|LOAN_PAYMENT_REQUIRED/);
 await assert.rejects(()=>db.exec("delete from uc_money_deductions"),/IMMUTABLE|immutable/i);
 await assert.rejects(()=>db.exec("update payments set status='pending' where id='ded-ins'"),/USE_COMPANY_BANK_PAYMENT|BANK_PAYMENT_IMMUTABLE/);
 // Bank loan paid straight to the dealer (20261204000200). Sample numbers like
 // PPU7298: invoice 84,891.52, deposit 10,100, loan 74,800 of which the bank kept
 // 1,500 and the dealer got 73,300; the dealer's fixed amount is 76,500.
 await db.exec(migration('20261122000100_payments_view_permission.sql'));
 await db.exec(migration('20261204000100_consignment_loan_in.sql'));
 await db.exec(migration('20261204000200_dealer_took_loan.sql'));
 await makeCase('took-case',{terms:'fixed_amount',price:84891.52,booking:10100,loan:74800,purchase:76500});
 const tk0=await cf('snapshot',{carId:'took-case'});assert.equal(tk0.case.loan_cents,7479152);assert.equal(tk0.review.dealerPayableCents,7650000);assert.equal(tk0.dealerLoan,null);
 const took=(extra={})=>({carId:'took-case',loanCents:7480000,chargeCents:150000,chargeLabel:'Loan charge · Sample Capital',takenOn:'2026-11-08',requestId:req(),...extra});
 await assert.rejects(()=>call('uc_consignment_finance','a','dealer_took_loan',took()),/NOT_ALLOWED/);
 await assert.rejects(()=>cf('dealer_took_loan',took({loanCents:7479000})),/LOAN_LESS_THAN_LINE/);
 await assert.rejects(()=>cf('dealer_took_loan',took({chargeCents:7480000})),/INVALID/);
 await assert.rejects(()=>cf('dealer_took_loan',took({takenOn:'2099-01-01'})),/INVALID/);
 await assert.rejects(()=>cf('dealer_took_loan',took({dealerCents:1})),/INVALID/);
 const tookData=took(),tk=await cf('dealer_took_loan',tookData);
 assert.deepEqual({...tk.dealerLoan,recordedAt:undefined,recordedByName:undefined},{loanCents:7480000,lineCents:7479152,chargeCents:150000,dealerCents:7330000,refundCents:848,chargeLabel:'Loan charge · Sample Capital',takenOn:'2026-11-08',recordedAt:undefined,recordedByName:undefined});
 assert.equal(tk.car.money_received,true);assert.equal(tk.car.disbursement_status,'disbursed');assert.equal(String(tk.car.disbursement_date).slice(0,10),'2026-11-08');
 const tkLoan=tk.payments.find(p=>p.id===tk.case.loan_payment_id);assert.equal(tkLoan.status,'transferred');assert.equal(tkLoan.bank_paid_cents,7479152);
 const tkCharge=tk.payments.find(p=>p.type==='misc_cost');assert.equal(Number(tkCharge.amount),1500);assert.equal(tkCharge.status,'transferred');assert.equal(tkCharge.bank_paid_cents,150000);
 const tkRefund=tk.payments.find(p=>p.type==='customer_refund');assert.equal(Number(tkRefund.amount),8.48);assert.equal(tkRefund.status,'pending');
 const tkMisc=(await db.query("select misc_costs from cars where id='took-case'")).rows[0].misc_costs;assert.equal(tkMisc.length,1);assert.equal(tkMisc[0].loanDeduction,true);assert.equal(Number(tkMisc[0].amount),1500);
 // Same request again: same answer, nothing posted twice. A second save is refused.
 const tkJournals=async()=>(await db.query("select id,lines from journal_entries where car_id='took-case' and not coalesce(voided,false) order by id")).rows;
 const tkBefore=(await tkJournals()).length;await cf('dealer_took_loan',tookData);assert.equal((await tkJournals()).length,tkBefore);
 await assert.rejects(()=>cf('dealer_took_loan',took()),/DEALER_LOAN_ALREADY_SAVED/);
 await assert.rejects(()=>db.exec("update uc_consignment_dealer_loans set dealer_cents=1"),/IMMUTABLE|immutable|NOT_ALLOWED|INVESTOR/i);
 // Books: every entry balances; no bank account is touched; the loan part of the invoice is cleared.
 const tkSum=async acct=>{let d=0,c=0;for(const j of await tkJournals())for(const l of j.lines)if(l.accountId===acct){d+=Math.round(Number(l.debit)*100);c+=Math.round(Number(l.credit)*100);}return d-c;};
 for(const j of await tkJournals()){const d=j.lines.reduce((s,l)=>s+Math.round(Number(l.debit)*100),0),c=j.lines.reduce((s,l)=>s+Math.round(Number(l.credit)*100),0);assert.equal(d,c,j.id);assert.ok(!j.lines.some(l=>l.accountId.startsWith('acct-bank')),j.id);}
 assert.equal(await tkSum('acct-ar'),1010000,'only the deposit is still to collect');
 assert.equal(await tkSum('acct-customer-refunds'),-848);assert.equal(await tkSum('acct-ap'),0);assert.equal(await tkSum('acct-inv-own'),150000);
 // The car to-do does not ask for an invoice or receipt for the bank's charge.
 const tkCase=(await db.query('select uc_car_cases() c')).rows[0].c['took-case'];assert.equal(tkCase.missingDocs,0);assert.equal(tkCase.toCollectCents,1010000);
 // The dealer payout is only the rest: 76,500 - 73,300 = 3,200. Our result is less the bank's charge.
 const tkReview=(await cf('snapshot',{carId:'took-case'})).review;assert.equal(tkReview.dealerHeldCents,7330000);assert.equal(tkReview.dealerPayableCents,320000);assert.equal(tkReview.dealerOwesCompanyCents,0);assert.equal(tkReview.companyResultCents,689152);
 const tkClosed=await approve('took-case');assert.equal(tkClosed.case.settlement.dealerPayableCents,320000);
 assert.equal(Number(tkClosed.payments.find(p=>p.id===tkClosed.case.dealer_payment_id).amount),3200);
 assert.equal(await tkSum('acct-consign-clearing'),0,'clearing is empty after approval');assert.equal(await tkSum('acct-inv-own'),0);assert.equal(await tkSum('acct-ap'),-320000,'only the dealer payout is owed');assert.equal(await tkSum('acct-rev-consign'),-689152);
 // An amended dealer amount keeps the same deduction.
 const tkAmend=(await cf('preview_adjustment',{carId:'took-case',fixedAmountCents:7700000})).preview;assert.equal(tkAmend.after.dealerBalanceCents,370000);assert.equal(tkAmend.payableCents,370000);
 // A dealer that got more than its amount owes us the difference.
 await makeCase('took-over',{terms:'fixed_amount',price:84891.52,booking:10100,loan:74800,purchase:70000});
 await cf('dealer_took_loan',{carId:'took-over',loanCents:7480000,chargeCents:0,takenOn:'2026-11-08',requestId:req()});
 const tkOver=(await cf('snapshot',{carId:'took-over'})).review;assert.equal(tkOver.dealerPayableCents,0);assert.equal(tkOver.dealerOwesCompanyCents,480000);
 // The app's server account still reads payments (uc_private_payment_rows uses uc_company_paid_cents).
 await db.exec('set role service_role');try{const pr=(await db.query("select * from uc_private_payment_rows where car_id='took-case'")).rows;assert.ok(pr.length>=4);}finally{await db.exec('reset role');}
 console.log('PASS dealer took the bank loan: no bank lines, charge as a paid car cost, refund for the loan above the deal, payout only the rest, balanced books, replay-safe');
 // Payment claims from the booking fee on (20261204000000 + 20261205000000): the
 // salesman proves the booking fee on a car still for sale, and part payments on a
 // Final deal car before delivery. The Director still confirms everything.
 await db.exec(migration('20261204000000_payment_claims.sql'));
 await db.exec("alter table customers add column if not exists booking_fee numeric;alter table customers add column if not exists is_dead boolean default false;alter table customers add column if not exists is_trashed boolean default false");
 await db.exec(migration('20261205000000_payment_claims_early.sql'));
 await db.exec("insert into garage_building_staff(id,name,username,password,role,business_access) values('s2','Other','other','discarded','salesperson','used_car')");
 const pc=(actor,action,data={})=>call('uc_payment_claim_action',actor,action,data);
 const pcSlip=async car=>{const path='payment-claims/'+car+'/'+(++n).toString(16).padStart(64,'0')+'.jpg';await db.query("insert into storage.objects values('finance-evidence',$1)",[path]);return {path,fileName:'slip.jpg',mimeType:'image/jpeg'};};
 const pcClaim=async(actor,car,piece,cents)=>(await pc(actor,'submit',{carId:car,piece,amountCents:cents,paidOn:day,method:'transfer',requestId:req(),...(await pcSlip(car))})).claim;
 await db.exec("insert into cars(id,make,model,status,purchase_price) values('booked-car','Honda','City','available',40000),('plain-car','Honda','Jazz','available',30000);insert into cars(id,make,model,status,purchase_price,assigned_salesperson) values('assigned-car','Honda','BR-V','available',30000,'s');insert into customers(id,name,interested_car_id,assigned_sales_id,booking_fee) values('booked-buyer','Buyer','booked-car','s',1000)");
 // Booked car: the booking customer's salesman only; a car with no booking or deal is closed.
 assert.deepEqual(await pc('s','submit_check',{carId:'booked-car'}),{ok:true});
 await assert.rejects(()=>pc('s2','submit_check',{carId:'booked-car'}),/NOT_YOUR_CAR/);
 await assert.rejects(()=>pc('s','submit_check',{carId:'plain-car'}),/NOT_YOUR_CAR/);
 await assert.rejects(()=>pc('s','submit_check',{carId:'assigned-car'}),/NO_DEAL_YET/);
 await db.exec("update customers set is_dead=true where id='booked-buyer'");await assert.rejects(()=>pc('s','submit_check',{carId:'booked-car'}),/NOT_YOUR_CAR/);await db.exec("update customers set is_dead=false where id='booked-buyer'");
 const bk=await pcClaim('s','booked-car','deposit',100000);assert.equal(bk.state,'waiting');
 const bkMine=(await pc('s','mine')).cars;assert.ok(bkMine.some(m=>m.carId==='booked-car'));assert.ok(!bkMine.some(m=>m.carId==='plain-car'||m.carId==='assigned-car'));
 assert.equal((await pc('s2','mine')).cars.some(m=>m.carId==='booked-car'),false);
 // The Director confirms: money in our bank, waiting to match on the car still for sale.
 const bkOk=await pc('d','confirm',{id:bk.id,bankAccountId:bank.id,bankReference:req(),receivedOn:day});
 assert.equal(bkOk.claim.state,'confirmed');assert.equal(bkOk.entry.amountCents,100000);assert.equal(bkOk.entry.state,'to_match');assert.equal(bkOk.entry.hasSlip,true);
 // Final deal done, not delivered yet: the customer pays 50,000 in two parts.
 await db.exec("insert into cars(id,make,model,status,purchase_price) values('deal-car','Honda','HR-V','sold',60000);insert into customers(id,name,interested_car_id,assigned_sales_id,cash_work_order) values('deal-buyer','Buyer','deal-car','s','{\"sellingPrice\":50000}')");
 const part1=await pcClaim('s','deal-car','balance',2500000),part2=await pcClaim('s','deal-car','balance',2500000);assert.notEqual(part1.id,part2.id);
 assert.equal((await pc('s','mine')).cars.find(m=>m.carId==='deal-car').claims.length,2);
 await pc('d','confirm',{id:part1.id,bankAccountId:bank.id,bankReference:req(),receivedOn:day});
 assert.equal((await pc('d','list',{carId:'deal-car'})).claims.filter(k=>k.state==='waiting').length,1);
 // A car sent out to a dealer stays closed to customer proofs.
 await db.exec("insert into cars(id,make,model,status,purchase_price,assigned_salesperson) values('out-car','Honda','Civic','sold',60000,'s');update cars set outgoing_consignment='{\"dealer\":\"D\"}' where id='out-car'");
 await assert.rejects(()=>pc('s','submit_check',{carId:'out-car'}),/NO_DEAL_YET/);
 console.log('PASS payment claims from the booking fee on: booked car by its salesman only, part payments before delivery, Director confirms to money in');
 // Undo money received (20261207000000): "Disbursed" pressed too fast.
 await db.exec(migration('20261207000000_undo_money_received.sql'));
 await db.exec("insert into cars(id,make,model,status,purchase_price,disbursement_status) values('undo-car','Mazda','3','delivered',50000,'pending');insert into payments(id,car_id,type,status,amount,recipient_type,recipient_id,recipient_name,description,created_at) values('loan_disbursement_undo-car','undo-car','loan_disbursement','pending',33600,'customer','undo-car','AmBank — Mazda 3','Bank loan receivable',now())");
 const undoBefore=await position(),undoRef='qaa9365qambp2611/014';
 const undoMoney=(await moneyIn('d','record',{carId:'undo-car',amountCents:3360000,receivedOn:day,bankAccountId:bank.id,bankReference:undoRef,note:'Bank loan · AmBank',requestId:req()})).entry;
 await db.exec("update cars set money_received=true,disbursement_status='disbursed',disbursement_date='"+day+"' where id='undo-car'");
 assert.equal(await position(),undoBefore+3360000);
 const undoJournal=async()=>(await db.query("select voided,void_reason from journal_entries where id=$1",['uc:money-received:'+undoMoney.id])).rows[0];
 assert.equal((await undoJournal()).voided,false);
 await assert.rejects(()=>moneyIn('a','undo',{id:undoMoney.id,reason:'x'}),/NOT_ALLOWED/);
 await assert.rejects(()=>moneyIn('d','undo',{id:undoMoney.id,reason:'  '}),/REASON_REQUIRED/);
 await assert.rejects(()=>moneyIn('d','undo',{id:undoMoney.id}),/INVALID/);
 await assert.rejects(()=>db.exec("delete from uc_bank_movements where source_id='"+undoMoney.id+"'"),/IMMUTABLE_HISTORY/);
 await assert.rejects(()=>db.exec("update journal_entries set voided=true where id='uc:money-received:"+undoMoney.id+"'"),/INVESTOR_JOURNAL_IMMUTABLE|USE_COMPANY_BANK_PAYMENT/);
 const undone=(await moneyIn('d','undo',{id:undoMoney.id,reason:'Pressed Disbursed too fast'})).undone;
 assert.deepEqual(undone,{moneyId:undoMoney.id,carId:'undo-car',amountCents:3360000,loanLineRemoved:true,carReset:true});
 assert.equal(await position(),undoBefore,'bank total back');
 assert.deepEqual(await undoJournal(),{voided:true,void_reason:'Undo: Pressed Disbursed too fast'});
 assert.equal((await moneyIn('a','list',{carId:'undo-car'})).entries.length,0);
 assert.equal((await db.query("select count(*)::int n from payments where id='loan_disbursement_undo-car'")).rows[0].n,0);
 const undoCar=(await db.query("select money_received,disbursement_status,disbursement_date from cars where id='undo-car'")).rows[0];
 assert.deepEqual(undoCar,{money_received:false,disbursement_status:'pending',disbursement_date:null});
 assert.equal((await db.query("select reason from uc_money_received_undone where money_id=$1",[undoMoney.id])).rows[0].reason,'Pressed Disbursed too fast');
 assert.deepEqual((await moneyIn('d','undo',{id:undoMoney.id,reason:'Again'})).undone,undone,'pressed twice: same answer');
 assert.equal((await db.query("select current_setting('autodream.money_undo',true) v")).rows[0].v,'');
 // The same bank reference can be saved again for the real money.
 const again=(await moneyIn('d','record',{carId:'undo-car',amountCents:3360000,receivedOn:day,bankAccountId:bank.id,bankReference:undoRef,requestId:req()})).entry;
 assert.equal(await position(),undoBefore+3360000);assert.notEqual(again.id,undoMoney.id);
 // Refused: loan deductions, a salesman's claim, an admin note on it, unknown money.
 await assert.rejects(()=>moneyIn('d','undo',{id:ded.id,reason:'x'}),/MONEY_HAS_DEDUCTIONS/);
 await assert.rejects(()=>moneyIn('d','undo',{id:bkOk.entry.id,reason:'x'}),/MONEY_FROM_CLAIM/);
 await assert.rejects(()=>moneyIn('d','undo',{id:got.id,reason:'x'}),/MONEY_HAS_NOTES/);
 await assert.rejects(()=>moneyIn('d','undo',{id:'00000000-0000-4000-8000-000000000000',reason:'x'}),/MONEY_NOT_FOUND/);
 // Money on a car whose loan is also in another way: the car is left as it is.
 const caseUndo=(await moneyIn('d','undo',{id:caseMoney.id,reason:'Test'})).undone;assert.equal(caseUndo.loanLineRemoved,false);
 assert.equal((await db.query("select count(*)::int n from payments where id='case-loan'")).rows[0].n,1,'older loan line kept');
 // Switch Take back <-> Profit sharing before approval (20261208000000).
 await db.exec(migration('20261208000000_consignment_switch_terms.sql'));
 await makeCase('switch-case',{terms:'fixed_amount',price:70000,purchase:50000});
 let sw=await cf('snapshot',{carId:'switch-case'});assert.equal(sw.case.terms,'fixed_amount');
 const swBody=(extra)=>({carId:'switch-case',expectedRevision:sw.termsRevision,reason:'Dealer agreed to share profit instead',requestId:req(),...extra});
 await assert.rejects(()=>call('uc_consignment_finance','a','correct_terms',swBody({terms:'profit_split',dealerBasisPoints:4000})),/NOT_ALLOWED/);
 await assert.rejects(()=>cf('correct_terms',swBody({terms:'profit_split'})),/CONSIGNMENT_PERCENT_REQUIRED/);
 await assert.rejects(()=>cf('correct_terms',swBody({terms:'profit_split',dealerBasisPoints:4000,reason:'no'})),/CORRECTION_REASON_REQUIRED/);
 await assert.rejects(()=>cf('correct_terms',swBody({terms:'nope',dealerBasisPoints:4000})),/INVALID/);
 const toShare=swBody({terms:'profit_split',dealerBasisPoints:4000});
 sw=await cf('correct_terms',toShare);assert.equal(sw.case.terms,'profit_split');assert.equal(sw.case.dealer_basis_points,4000);
 assert.equal(sw.car.consignment.terms,'profit_split');assert.equal(Number(sw.car.consignment.splitPercent),40);
 assert.equal((await cf('correct_terms',toShare)).case.terms,'profit_split','replay: same answer');
 assert.ok(sw.review,'the dealer amount is worked out on the new terms');
 await assert.rejects(()=>cf('correct_terms',toShare.requestId?{...toShare,dealerBasisPoints:3000}:toShare),/REQUEST_CHANGED/);
 // Back to Take back with a new amount, then an ordinary amount correction still works.
 sw=await cf('correct_terms',{carId:'switch-case',expectedRevision:sw.termsRevision,reason:'Back to the take back deal',requestId:req(),terms:'fixed_amount',fixedAmountCents:4800000});
 assert.equal(sw.case.terms,'fixed_amount');assert.equal(sw.case.dealer_basis_points,null);assert.equal(Number(sw.case.fixed_cents),4800000);assert.equal(Number(sw.car.consignment.fixedAmount),48000);
 sw=await cf('correct_terms',{carId:'switch-case',expectedRevision:sw.termsRevision,reason:'Same type, new amount',requestId:req(),terms:'fixed_amount',fixedAmountCents:4700000});
 assert.equal(Number(sw.case.fixed_cents),4700000);
 assert.equal((await db.query("select count(*)::int n from uc_consignment_corrections where car_id='switch-case'")).rows[0].n,3);
 await assert.rejects(()=>db.exec("update uc_consignment_cases set terms='profit_split',dealer_basis_points=1 where car_id='switch-case'"),/IMMUTABLE_HISTORY/);
 // Old agreement no longer counts; after a new one and approval, switching is refused.
 const swDoc=await cf('proof_prepare',{carId:'switch-case',fileName:'agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[swDoc.path]);await cf('proof_confirm',{documentId:swDoc.documentId});
 await approve('switch-case');sw=await cf('snapshot',{carId:'switch-case'});
 await assert.rejects(()=>cf('correct_terms',{carId:'switch-case',expectedRevision:sw.termsRevision,reason:'Too late to switch',requestId:req(),terms:'profit_split',dealerBasisPoints:4000}),/CONSIGNMENT_APPROVED_CORRECTION_REQUIRED/);
 console.log('PASS switch dealer terms before approval: Director only, reason needed, take back <-> profit sharing both ways, replay-safe, refused after approval');
 // Undo deal + Save deal, no reason, no history (20261209000000).
 await db.exec(migration('20261209000000_undo_dealer_deal.sql'));
 await makeCase('undo-deal',{terms:'fixed_amount',price:70000,purchase:50000});
 let ud=await cf('snapshot',{carId:'undo-deal'});
 // Save deal before approval: switch and change amount, no reason, nothing in corrections.
 await assert.rejects(()=>call('uc_consignment_finance','a','set_terms',{carId:'undo-deal',expectedRevision:ud.termsRevision,terms:'profit_split',dealerBasisPoints:4000,requestId:req()}),/NOT_ALLOWED/);
 ud=await cf('set_terms',{carId:'undo-deal',expectedRevision:ud.termsRevision,terms:'profit_split',dealerBasisPoints:4000,requestId:req()});
 assert.equal(ud.case.terms,'profit_split');assert.equal(ud.case.dealer_basis_points,4000);assert.equal(Number(ud.car.consignment.splitPercent),40);
 ud=await cf('set_terms',{carId:'undo-deal',expectedRevision:ud.termsRevision,terms:'fixed_amount',fixedAmountCents:4900000,requestId:req()});
 assert.equal(ud.case.terms,'fixed_amount');assert.equal(Number(ud.case.fixed_cents),4900000);
 assert.equal((await db.query("select count(*)::int n from uc_consignment_corrections where car_id='undo-deal'")).rows[0].n,0,'no history');
 await assert.rejects(()=>cf('set_terms',{carId:'undo-deal',expectedRevision:ud.termsRevision,terms:'fixed_amount',fixedAmountCents:4900000,requestId:req()}),/NO_CORRECTION_CHANGE/);
 await assert.rejects(()=>cf('undo_approve',{carId:'undo-deal',requestId:req()}),/CONSIGNMENT_NOT_APPROVED/);
 // Agreement for these terms, approve, then undo.
 const udDoc=await cf('proof_prepare',{carId:'undo-deal',fileName:'agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[udDoc.path]);await cf('proof_confirm',{documentId:udDoc.documentId});
 const ap1=await approve('undo-deal');const payId=ap1.case.dealer_payment_id;assert.ok(payId);
 assert.equal((await db.query("select count(*)::int n from journal_entries where id='uc:consign-close:undo-deal'")).rows[0].n,1);
 {const tr=(await cf('snapshot',{carId:'undo-deal'})).termsRevision;await assert.rejects(()=>cf('set_terms',{carId:'undo-deal',expectedRevision:tr,terms:'fixed_amount',fixedAmountCents:4800000,requestId:req()}),/CONSIGNMENT_ALREADY_APPROVED/);}
 await assert.rejects(()=>call('uc_consignment_finance','a','undo_approve',{carId:'undo-deal',requestId:req()}),/NOT_ALLOWED/);
 const undoBody={carId:'undo-deal',requestId:req()};
 ud=await cf('undo_approve',undoBody);
 assert.equal(ud.case.approved_at,null);assert.equal(ud.case.settlement,null);assert.equal(ud.case.dealer_payment_id,null);assert.ok(ud.review,'back to the review');
 assert.equal((await db.query("select count(*)::int n from journal_entries where id='uc:consign-close:undo-deal'")).rows[0].n,0,'books entry removed');
 assert.equal((await db.query('select count(*)::int n from payments where id=$1',[payId])).rows[0].n,0,'dealer payout bill removed');
 assert.equal((await db.query("select count(*)::int n from uc_consignment_bill_sources where source_journal_id='uc:consign-close:undo-deal'")).rows[0].n,0);
 assert.equal((await db.query("select consignment_settlement from cars where id='undo-deal'")).rows[0].consignment_settlement,null);
 assert.equal((await cf('undo_approve',undoBody)).case.approved_at,null,'pressed twice: same answer');
 // Change the deal and approve again: a fresh books entry and payout.
 ud=await cf('set_terms',{carId:'undo-deal',expectedRevision:ud.termsRevision,terms:'fixed_amount',fixedAmountCents:4800000,requestId:req()});
 const udDoc2=await cf('proof_prepare',{carId:'undo-deal',fileName:'agreement.pdf',mimeType:'application/pdf',sizeBytes:100,sha256:(++n).toString(16).padStart(64,'0')});await db.query("insert into storage.objects values('finance-evidence',$1)",[udDoc2.path]);await cf('proof_confirm',{documentId:udDoc2.documentId});
 const ap2=await approve('undo-deal');assert.ok(ap2.case.approved_at);
 assert.equal((await db.query("select count(*)::int n from journal_entries where id='uc:consign-close:undo-deal' and not voided")).rows[0].n,1);
 const bal=(await db.query("select sum((l->>'debit')::numeric)-sum((l->>'credit')::numeric) d from journal_entries j,jsonb_array_elements(j.lines) l where j.car_id='undo-deal' and not j.voided")).rows[0].d;assert.equal(Number(bal),0,'books balance');
 // Dealer already paid (consign-one has a part payment): refused.
 await assert.rejects(()=>cf('undo_approve',{carId:'consign-one',requestId:req()}),/DEALER_ALREADY_PAID|DEAL_ADJUSTED_AFTER_APPROVE/);
 await assert.rejects(()=>db.exec("delete from journal_entries where id='uc:consign-close:undo-deal'"),/IMMUTABLE|INVESTOR_JOURNAL|HISTORY_LOCKED/);
 await assert.rejects(()=>db.exec("delete from uc_consignment_bill_sources where car_id='undo-deal'"),/IMMUTABLE|INVESTOR_JOURNAL|HISTORY_LOCKED/);
 // Save deal also sets "Bought for"; the old unpaid payout can be removed before approval.
 await db.exec(migration('20261209010000_save_deal_purchase_price.sql'));
 await db.exec(migration('20261209020000_save_deal_price.sql'));
 await makeCase('price-deal',{terms:'fixed_amount',price:70000,purchase:50000});
 let pd=await cf('snapshot',{carId:'price-deal'});
 pd=await cf('set_terms',{carId:'price-deal',expectedRevision:pd.termsRevision,terms:'fixed_amount',fixedAmountCents:4200000,requestId:req()});
 assert.equal(Number(pd.car.purchase_price),42000,'take back is the bought-for price');
 pd=await cf('set_terms',{carId:'price-deal',expectedRevision:pd.termsRevision,terms:'profit_split',dealerBasisPoints:5000,requestId:req()});
 assert.equal(Number(pd.car.purchase_price),42000,'profit sharing keeps the same purchase price');assert.equal(Number(pd.case.capital_cents),4200000);
 pd=await cf('set_terms',{carId:'price-deal',expectedRevision:pd.termsRevision,terms:'profit_split',dealerBasisPoints:4000,capitalCents:2100000,requestId:req()});
 assert.equal(Number(pd.case.capital_cents),2100000);assert.equal(Number(pd.car.purchase_price),21000);assert.equal(pd.case.dealer_basis_points,4000);
 assert.equal(pd.review.companyResultCents+pd.review.dealerPayableCents+pd.review.costCents,7000000,'review uses the new purchase price');
 await assert.rejects(()=>cf('set_terms',{carId:'price-deal',expectedRevision:pd.termsRevision,terms:'fixed_amount',fixedAmountCents:2100000,capitalCents:1,requestId:req()}),/INVALID/);
 await db.query("insert into payments(id,car_id,type,status,amount,recipient_type,recipient_name) values('old-payout','price-deal','consignment_payout','pending',24044.78,'dealer','2TN')");
 const delSql=readFileSync(new URL('./fixtures-delete-old-payout.sql',import.meta.url),'utf8').replace("'1785125634276-pdfy8xhxh'","'price-deal'");
 await assert.rejects(()=>db.exec("delete from payments where id='old-payout'"),/HISTORY_LOCKED|IMMUTABLE/);
 await db.exec(delSql);
 assert.equal((await db.query("select count(*)::int n from payments where id='old-payout'")).rows[0].n,0,'old payout removed');
 await assert.rejects(()=>db.exec(delSql),/EXPECTED_ONE_DEALER_PAYOUT_FOUND_0/,'second run changes nothing');
 console.log('PASS save deal sets bought-for; old unpaid dealer payout removed safely');
 // Dealer took PART of the loan, the rest came to us (20261209030000). Loan 87,000:
 // dealer took 80,000, bank kept 500, 6,500 came into our account.
 const tookOld=(await db.query("select car_id,loan_cents,charge_cents,dealer_cents from uc_consignment_dealer_loans order by car_id")).rows;
 await db.exec(migration('20261209030000_dealer_took_part.sql'));
 assert.deepEqual((await db.query("select car_id,loan_cents,charge_cents,dealer_cents,us_cents from uc_consignment_dealer_loans order by car_id")).rows,tookOld.map(r=>({...r,us_cents:0})),'rows saved before keep us = 0');
 assert.equal((await cf('snapshot',{carId:'took-case'})).dealerLoan.usCents,0);
 await makeCase('took-part',{terms:'fixed_amount',price:97000,booking:10000,loan:87000,purchase:82000});
 const tp0=await cf('snapshot',{carId:'took-part'});const tpLine=tp0.case.loan_cents;assert.equal(tpLine,8700000);
 const tpData=(extra={})=>({carId:'took-part',loanCents:8700000,chargeCents:50000,chargeLabel:'Loan charge · Sample Bank',usCents:650000,takenOn:'2026-11-08',requestId:req(),...extra});
 await assert.rejects(()=>cf('dealer_took_loan',tpData({usCents:8700000})),/INVALID/,'dealer must take something');
 await assert.rejects(()=>cf('dealer_took_loan',tpData({usCents:-1})),/INVALID/);
 await assert.rejects(()=>cf('dealer_took_loan',tpData({usCents:'650000'})),/INVALID/);
 const tpSum=async acct=>Number((await db.query("select coalesce(sum(((l->>'debit')::numeric-(l->>'credit')::numeric)*100),0) s from journal_entries j cross join lateral jsonb_array_elements(j.lines) l where j.car_id='took-part' and not coalesce(j.voided,false) and l->>'accountId'=$1",[acct])).rows[0].s);
 const tpBefore={clr:await tpSum('acct-consign-clearing'),inv:await tpSum('acct-inv-own'),ar:await tpSum('acct-ar')};
 const tpSaved=tpData(),tp=await cf('dealer_took_loan',tpSaved);
 assert.equal(tp.dealerLoan.dealerCents,8000000);assert.equal(tp.dealerLoan.usCents,650000);assert.equal(tp.dealerLoan.chargeCents,50000);
 assert.equal(tp.car.money_received,false,'our part is not in yet');assert.equal(tp.car.disbursement_status,'processing');
 const tpLoan=tp.payments.find(p=>p.id===tp.case.loan_payment_id);assert.equal(tpLoan.status,'pending');assert.equal(tpLoan.bank_paid_cents,8700000-650000,'only our 6,500 still to receive');
 assert.equal((await cf('dealer_took_loan',tpSaved)).dealerLoan.usCents,650000,'replay-safe');
 assert.equal(await tpSum('acct-consign-clearing')-tpBefore.clr,8000000);assert.equal(await tpSum('acct-inv-own')-tpBefore.inv,50000);
 assert.equal(await tpSum('acct-ar')-tpBefore.ar,-(8700000-650000),'loan line cleared except our 6,500');
 // Our 6,500 is recorded like any money received; more than that is refused.
 const tpBody={carId:'took-part',amountCents:650000,receivedOn:'2026-11-09',bankAccountId:bankData().bankAccountId,requestId:req()};
 await assert.rejects(()=>moneyIn('d','record',{...tpBody,requestId:req(),amountCents:650001,loanPaymentId:tpLoan.id,deductions:[{label:'Bank fee',group:'bank_fee',amountCents:1}]}),/PAYMENT_EXCEEDS_BALANCE/);
 const tpIn=(await moneyIn('d','record',tpBody)).entry;assert.equal(tpIn.amountCents,650000);
 const tpReview=(await cf('snapshot',{carId:'took-part'})).review;assert.equal(tpReview.dealerHeldCents,8000000);assert.equal(tpReview.dealerPayableCents,200000,'dealer is owed only 82,000 - 80,000');
 for(const j of (await db.query("select id,lines from journal_entries where car_id='took-part' and not coalesce(voided,false)")).rows){const d=j.lines.reduce((s,l)=>s+Math.round(Number(l.debit)*100),0),c=j.lines.reduce((s,l)=>s+Math.round(Number(l.credit)*100),0);assert.equal(d,c,j.id);}
 await db.exec('set role service_role');try{assert.ok((await db.query("select * from uc_private_payment_rows where car_id='took-part'")).rows.length>=2);}finally{await db.exec('reset role');}
 console.log('PASS dealer took part of the loan: rest stays on the loan line for our bank, car processing until it comes, dealer payout less what it took, balanced books, older rows unchanged');
 console.log('PASS undo dealer deal: Save deal with no reason and no history, Undo removes the approve books entry and unpaid payout, approve again works, refused once the dealer is paid');
 console.log('PASS undo money received: Director only, bank line removed, books entry cancelled, loan line from the same press removed, car back to waiting, reference reusable, replay-safe');
 if(db.isPostgres){
  const a=await db.connection(),b=await db.connection();try{
   await makeCase('race-receipt',{price:70000});const rr=await cf('snapshot',{carId:'race-receipt'}),rd=await evidence(rr.case.customer_payment_id,'payment');
   const receiptData={paymentId:rr.case.customer_payment_id,amountCents:1000000,receiptDocumentId:rd,...bankData(),requestId:req()};const movements=Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n);
   const raceReceipt=await Promise.all([a,b].map(c=>c.query('select uc_company_bank_receipt($1,$2,$3) result',['d','record',receiptData])));assert.equal(raceReceipt[0].rows[0].result.receiptId,raceReceipt[1].rows[0].result.receiptId);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),movements+1);
   const raceClosed=await approve('race-receipt'),rp=raceClosed.case.dealer_payment_id;await evidence(rp,'invoice');const rpa=await evidence(rp,'payment'),rpb=await evidence(rp,'payment');const racePay=await Promise.allSettled([a,b].map((c,i)=>c.query('select uc_company_bank_money($1,$2,$3) result',['d','record',{...bankData(),allocations:[{paymentId:rp,amountCents:Math.round(raceClosed.payments.find(p=>p.id===rp).amount*100),documentId:i?rpb:rpa}],requestId:req()}])));
   assert.equal(racePay.filter(x=>x.status==='fulfilled').length,1);const failed=racePay.find(x=>x.status==='rejected');assert.match(failed.reason.message,/PAYMENT_EXCEEDS_BALANCE/);assert.equal(Number((await db.query('select count(*) n from uc_bank_movements')).rows[0].n),movements+2);
   await makeCase('race-approval',{price:70000});const ra=await cf('snapshot',{carId:'race-approval'});const transitions=await Promise.allSettled([a.query('select uc_consignment_finance($1,$2,$3) result',['d','approve',{carId:'race-approval',expectedRevision:ra.review.sourceRevision,costsConfirmed:true,requestId:req()}]),b.query('select uc_consignment_finance($1,$2,$3) result',['d','correct_terms',{carId:'race-approval',expectedRevision:ra.termsRevision,dealerBasisPoints:4000,reason:'Concurrent agreement correction',requestId:req()}])]);assert.equal(transitions.filter(x=>x.status==='fulfilled').length,1);assert.match(transitions.find(x=>x.status==='rejected').reason.message,/CONSIGNMENT_APPROVED_CORRECTION_REQUIRED|SOURCE_CHANGED|CONSIGNMENT_CONTRACT_REQUIRED/);
   await db.exec("insert into cars(id,make,model,status,purchase_price) values('race-outgoing','Toyota','Vios','available',50000);insert into customers(id,name,interested_car_id) values('race-outgoing-buyer','Buyer','race-outgoing')");const raceSendData={carId:'race-outgoing',dealer:'Dealer',amountCents:6000000,soldOn:day};const raceSendReview=await call('uc_outgoing_send','d','prepare_send',raceSendData);const raceOutgoing=await Promise.allSettled([a.query('select uc_outgoing_send($1,$2,$3) result',['d','send',{...raceSendData,expectedRevision:raceSendReview.sourceRevision,requestId:req()}]),b.query(`update customers set cash_work_order='{"sellingPrice":70000}' where id='race-outgoing-buyer'`)]);assert.equal(raceOutgoing.filter(x=>x.status==='fulfilled').length,1);assert.match(raceOutgoing.find(x=>x.status==='rejected').reason.message,/OUTGOING_SOURCE_REVIEW_REQUIRED|OUTGOING_CUSTOMER_REVIEW_REQUIRED/);const racedState=(await db.query("select c.outgoing_consignment,b.cash_work_order from cars c join customers b on b.interested_car_id=c.id where c.id='race-outgoing'")).rows[0];assert.equal(!!racedState.outgoing_consignment, !racedState.cash_work_order);
   console.log('PASS real PostgreSQL concurrency: duplicate receipt once, competing full payouts once, approval vs terms correction serialized without lost update');
  }finally{await a.end();await b.end();}
 }
 console.log('PASS incoming consignment: private Director case, held receipts, source costs and invoice gates, signed settlement, partial payouts, immutable source and balanced actual-bank accounting');
}finally{await db.close();}

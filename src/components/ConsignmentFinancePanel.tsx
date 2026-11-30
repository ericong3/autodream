import {useEffect,useState,type ReactNode} from 'react';
import {Download} from 'lucide-react';
import {rowToPayment,useStore} from '../store';
import type {Car,Payment} from '../types';
import {consignmentRequest,consignmentReviewMessage,type ConsignmentSnapshot,type ConsignmentOpenPreview,type ConsignmentAdjustmentPreview} from '../lib/consignmentFinance';
import {useInvestorQuery,useInvestorAction,prepareProof,formatCents,parseRinggit} from '../lib/investorFinance';
import {consignmentBasisPoints} from '../../shared/consignmentRules.mjs';
import {paymentBalanceCents} from '../lib/companyBankPayments';
import {PendingSaves} from './InvestorFinanceCar';
import CompanyPaymentDocuments from './CompanyPaymentDocuments';
import CompanyBankReceiptDialog from './CompanyBankReceiptDialog';
import CompanyBankPaymentDialog from './CompanyBankPaymentDialog';
import ConfirmSheet from './ConfirmSheet';
import Modal from './Modal';
import ConsignmentSettlementAdjustment from './ConsignmentSettlementAdjustment';
import './carSummary.css';

// Server message for DEALER_BANK_DETAILS_REQUIRED (server/usedCar/consignmentFinance.mjs).
const DEALER_BANK_MISSING='Complete the dealer bank name, account number and account holder first.';
const INBOUND=['customer_collection','loan_disbursement','consignment_collection','supplier_credit_collection'];
// Plain names for the money and bills on a dealer deal.
const PAY_LABEL:Record<string,string>={customer_collection:'Customer pays us',loan_disbursement:'Bank loan',purchase_settlement:'Old loan to settle',consignment_payout:'Dealer payout',consignment_collection:'Dealer pays us',supplier_credit_collection:'Supplier refund',customer_refund:'Refund to the customer',repair:'Repair',misc_cost:'Cost',panel_charge:'Panel charge'};
const when=(iso:string)=>new Date(iso).toLocaleString('en-MY',{day:'numeric',month:'short',year:'numeric',hour:'numeric',minute:'2-digit'});

/** The final deal with the dealer: profit sharing (a % of the net profit) or a fixed take-back amount. */
export type DealTerms={terms:'profit_split'|'fixed_amount';splitPercent?:number;fixedAmount?:number};

/**
 * The dealer deal for a consignment car: open it, check the bills, approve what
 * the dealer receives, and record its money. `embedded` sits inside the sold-car
 * page's Dealer approved step; otherwise it is its own glass panel.
 */
export default function ConsignmentFinancePanel({car,actorId,role,embedded=false,papers,onSaveTerms}:{car:Car;actorId:string;role:string;embedded?:boolean;
 /** The dealer's papers (settlement receipt, take-in summary) for a given deal. */
 papers?:{busy:'settlement'|'summary'|null;make:(kind:'settlement'|'summary',deal:DealTerms)=>void};
 /** Saves the chosen final deal on the car (Director, before the deal is opened). */
 onSaveTerms?:(deal:DealTerms)=>Promise<void>}){
 const director=role==='director',canUpload=director||role==='admin';
 const query=useInvestorQuery<ConsignmentSnapshot>(`consignment:${actorId}:${role}:${car.id}`,()=>consignmentRequest('snapshot',{carId:car.id}));
 const act=useInvestorAction(actorId),[share,setShare]=useState(String(car.consignment?.splitPercent??50)),[preview,setPreview]=useState<ConsignmentOpenPreview|null>(null),[file,setFile]=useState<File|null>(null),[uploading,setUploading]=useState(false),[error,setError]=useState(''),[costsConfirmed,setCostsConfirmed]=useState(false),[agreementLater,setAgreementLater]=useState(false),[confirm,setConfirm]=useState<'open'|'approve'|'correct_terms'|'correct_bill'|null>(null),[documentPayment,setDocumentPayment]=useState(''),[receipt,setReceipt]=useState<Payment|null>(null),[payment,setPayment]=useState<Payment|null>(null),[agreementLink,setAgreementLink]=useState('');
 const [amending,setAmending]=useState(false);
 const [billPreview,setBillPreview]=useState<ConsignmentAdjustmentPreview|null>(null),[billReviewBusy,setBillReviewBusy]=useState(false);
 const [billForm,setBillForm]=useState<{payment:Payment;amount:string;reason:string;invoice:string}|null>(null);
 const [correcting,setCorrecting]=useState(false),[correctedValue,setCorrectedValue]=useState(''),[correctionReason,setCorrectionReason]=useState('');
 // The deal review matches the dealer by id or name (case-insensitive), same as the server.
 const dealerKey=car.consignment?.dealer?.trim().toLowerCase()??'',dealer=useStore(s=>s.dealers.find(d=>d.id===car.consignment?.dealer||d.name.trim().toLowerCase()===dealerKey));
 const [bankForm,setBankForm]=useState<{bankName:string;bankAccountNumber:string;bankAccountHolder:string}|null>(null),[bankSaving,setBankSaving]=useState(false);
 const data=query.data,k=data?.case,review=k?.settlement??data?.review;
 useEffect(()=>{setCostsConfirmed(false);setAgreementLater(false);setConfirm(current=>current==='approve'?null:current);},[data?.review?.sourceRevision]);
 const noAgreement=!data?.documents?.length||data.agreementReviewRequired===true;
 useEffect(()=>{setConfirm(current=>current==='correct_terms'?null:current);setCorrecting(false);},[data?.termsRevision]);
 let correctionValid=false;try{correctionValid=correctedValue.trim()!==''&&(k?.terms==='profit_split'?Number.isFinite(consignmentBasisPoints(Number(correctedValue))):parseRinggit(correctedValue)!==null);}catch{/* Invalid input remains unsaveable. */}
 useEffect(()=>{setBillPreview(null);setBillForm(null);setConfirm(current=>current==='correct_bill'?null:current);},[data?.billRevision]);
 const slotPrefix=`consignment:${car.id}:`,pending=act.pending.filter(p=>p.slot.startsWith(slotPrefix));
 const apply=async(saved:ConsignmentSnapshot|null)=>{
  if(!saved||useStore.getState().currentUser?.id!==actorId)return;
  useStore.getState().applyCompanyBankPayment(actorId,{payments:saved.payments??[],journals:saved.journals??[],...(saved.repairs?{repairs:saved.repairs}:{}),...(saved.car?{car:saved.car}:{})});setPreview(null);setCostsConfirmed(false);await query.reload();
 };
 const check=async()=>{setError('');try{const dealerBasisPoints=car.consignment?.terms==='profit_split'?consignmentBasisPoints(Number(share)):undefined;const r=await consignmentRequest<{preview:ConsignmentOpenPreview}>('preview_open',{carId:car.id,...(dealerBasisPoints!==undefined?{dealerBasisPoints}:{})});if(useStore.getState().currentUser?.id===actorId)setPreview(r.preview);}catch(e){setError(e instanceof Error?e.message:'Could not load this deal.');}};
 const mutate=async(action:'open'|'approve'|'correct_terms'|'correct_bill')=>{
  if(action==='correct_bill'&&billForm&&data?.billRevision){if(k?.approved_at&&!billPreview)return;const billAction=k?.approved_at?'adjust_approved_bill':'correct_bill';const saved=await act.run<ConsignmentSnapshot>(slotPrefix+billAction,billAction,{scope:'consignment_finance',carId:car.id,paymentId:billForm.payment.id,amountCents:parseRinggit(billForm.amount),invoiceDocumentId:billForm.invoice,reason:billForm.reason,expectedRevision:k?.approved_at?billPreview?.sourceRevision:data.billRevision},'Correct unpaid car bill');await apply(saved);if(saved)setBillForm(null);}
  if(action==='correct_terms'&&k&&data?.termsRevision){const corrected=k.terms==='profit_split'?{dealerBasisPoints:consignmentBasisPoints(Number(correctedValue))}:{fixedAmountCents:parseRinggit(correctedValue)};const saved=await act.run<ConsignmentSnapshot>(slotPrefix+'correct_terms','correct_terms',{scope:'consignment_finance',carId:car.id,expectedRevision:data.termsRevision,reason:correctionReason,...corrected},'Correct dealer terms');await apply(saved);if(saved){setCorrecting(false);setCorrectionReason('');}}
  if(action==='open'&&preview)await apply(await act.run<ConsignmentSnapshot>(slotPrefix+'open','open',{scope:'consignment_finance',carId:car.id,...(preview.dealerBasisPoints!==null?{dealerBasisPoints:preview.dealerBasisPoints}:{}),expectedRevision:preview.sourceRevision},'Open consignment deal'));
  if(action==='approve'&&data?.review&&costsConfirmed)await apply(await act.run<ConsignmentSnapshot>(slotPrefix+'approve','approve',{scope:'consignment_finance',carId:car.id,expectedRevision:data.review.sourceRevision,costsConfirmed:true,...(noAgreement&&agreementLater?{documentsToFollow:true}:{})},'Approve dealer settlement'));
 };
 const upload=async()=>{if(!file)return;setUploading(true);setError('');try{const proof=await prepareProof(file);if(useStore.getState().currentUser?.id!==actorId)return;await consignmentRequest('upload',{carId:car.id,...proof});if(useStore.getState().currentUser?.id===actorId){setFile(null);await query.reload();}}catch(e){setError(e instanceof Error?e.message:'Could not upload the agreement.');}finally{setUploading(false);}};
 const reviewBill=async()=>{if(!billForm)return;if(!k?.approved_at){setConfirm('correct_bill');return;}setBillReviewBusy(true);setError('');try{const r=await consignmentRequest<{preview:ConsignmentAdjustmentPreview}>('preview_bill_adjustment',{carId:car.id,paymentId:billForm.payment.id,amountCents:parseRinggit(billForm.amount),invoiceDocumentId:billForm.invoice,reason:billForm.reason});if(useStore.getState().currentUser?.id===actorId)setBillPreview(r.preview);}catch(e){setError(e instanceof Error?e.message:'Could not review the bill adjustment.');}finally{setBillReviewBusy(false);}};
 const billFamily=data?.approvedBillTotals?.find(t=>t.familyPaymentIds.includes(billForm?.payment.id??''));
 const billInvoices=k?.approved_at?(data?.supplierInvoices??[]).filter(d=>d.rootPaymentId===billFamily?.rootPaymentId):(data?.billInvoices??[]).filter(d=>d.paymentId===billForm?.payment.id);
 const rows=(data?.payments??[]).map(rowToPayment);
 const busy=!!act.busy||pending.length>0;

 // Small building blocks in the sold-car page style (carSummary.css).
 const fact=(label:string,value:ReactNode,strong=false)=><div className="flex justify-between gap-3 text-sm"><span className="text-gray-400">{label}</span><span className={`cs-num text-right ${strong?'text-white font-semibold':'text-gray-200'}`}>{value}</span></div>;
 const cell=(label:string,value:ReactNode,sub?:string)=><div className="cs-cell"><p className="cs-label">{label}</p><div className="text-sm text-white mt-0.5 cs-num">{value}</div>{sub&&<p className="text-xs text-gray-400 mt-0.5">{sub}</p>}</div>;
 const linkBtn='text-sm text-[#F2CF5B] hover:underline min-h-[36px]';
 const small='cs-btn !min-h-[34px] !px-3 !text-[13px]';
 const history=[
  ...(k?(data?.corrections??[]).map(entry=><div key={'t'+entry.id} className="text-sm text-gray-300 border-l-2 border-white/10 pl-3"><p className="text-white">Dealer terms changed</p><p>{k.terms==='profit_split'?`Dealer share ${(entry.before_terms.dealerBasisPoints??0)/100}% → ${(entry.after_terms.dealerBasisPoints??0)/100}%`:`Fixed amount ${formatCents(entry.before_terms.fixedAmountCents)} → ${formatCents(entry.after_terms.fixedAmountCents)}`}</p><p className="text-gray-400">{entry.reason}</p><p className="text-xs text-gray-500">{entry.actorName} · {when(entry.created_at)}</p></div>):[]),
  ...(data?.settlementAdjustments??[]).map(a=><div key={'s'+a.id} className="text-sm text-gray-300 border-l-2 border-white/10 pl-3"><p className="text-white">Approved amount changed</p><p className="text-gray-400">{a.reason}</p><p className="text-xs text-gray-500">{a.actorName} · {when(a.created_at)}</p></div>),
  ...(data?.billCorrections??[]).map(entry=><div key={'b'+entry.id} className="text-sm text-gray-300 border-l-2 border-white/10 pl-3"><p className="text-white">Bill corrected: {formatCents(entry.before_payment.amount*100)} → {formatCents(entry.after_payment.amount*100)}</p><p className="text-gray-400">{entry.reason}</p><p className="text-xs text-gray-500">{entry.actorName} · {when(entry.created_at)}</p></div>),
 ];

 // The final deal chosen here. The papers follow it even before it is saved or the deal is opened.
 const savedTerms=car.consignment?.terms??'profit_split',savedTakeBack=car.consignment?.fixedAmount??car.purchasePrice??0;
 const [dealType,setDealType]=useState<'profit_split'|'fixed_amount'>(savedTerms),[takeBack,setTakeBack]=useState(savedTakeBack?String(savedTakeBack):''),[savingTerms,setSavingTerms]=useState(false),[termsError,setTermsError]=useState('');
 useEffect(()=>{setDealType(savedTerms);setShare(String(car.consignment?.splitPercent??50));setTakeBack(savedTakeBack?String(savedTakeBack):'');setTermsError('');},[savedTerms,car.consignment?.splitPercent,savedTakeBack]);
 let shareValid=false;try{consignmentBasisPoints(Number(share));shareValid=share.trim()!=='';}catch{/* An invalid share stays unsaveable. */}
 const takeBackCents=parseRinggit(takeBack);
 const choice:DealTerms|null=dealType==='profit_split'?(shareValid?{terms:'profit_split',splitPercent:Number(share)}:null):(takeBackCents!==null&&takeBackCents>0?{terms:'fixed_amount',fixedAmount:takeBackCents/100}:null);
 const choiceSaved=dealType===savedTerms&&(dealType==='profit_split'?shareValid&&Number(share)===(car.consignment?.splitPercent??50):takeBackCents===Math.round(savedTakeBack*100));
 const saveChoice=async()=>{if(!choice||!onSaveTerms)return;setSavingTerms(true);setTermsError('');try{await onSaveTerms(choice);}catch(e){setTermsError(e instanceof Error?e.message:'Could not save the final deal.');}finally{setSavingTerms(false);}};
 const lockedDeal:DealTerms|null=k?{terms:k.terms,splitPercent:(k.dealer_basis_points??0)/100,fixedAmount:k.fixed_cents/100}:null;
 const paperRow=(deal:DealTerms|null,note:string)=>papers?<div className="flex flex-wrap items-center gap-2"><span className="text-xs text-gray-400 w-full sm:w-auto">{note}</span>{(['settlement','summary'] as const).map(kind=><button key={kind} type="button" className={`${small} gap-1.5`} disabled={papers.busy!==null||!deal} onClick={()=>{if(deal)papers.make(kind,deal);}}><Download size={14}/>{papers.busy===kind?'Making the PDF…':kind==='settlement'?'Settlement receipt':'Take-in summary'}</button>)}</div>:null;

 return <section className={embedded?'space-y-3':'cs-page cs-glass p-4 sm:p-5 space-y-3'}>
  {!embedded&&<h3 className="text-white font-semibold">Dealer deal</h3>}
  {(error||act.error||query.error)&&<p role="alert" className="text-red-300 text-sm">{error||act.error?.message||query.error?.message}</p>}
  {director&&dealer&&error===DEALER_BANK_MISSING&&<button type="button" className="cs-btn-gold" onClick={()=>setBankForm({bankName:dealer.bankName??'',bankAccountNumber:dealer.bankAccountNumber??'',bankAccountHolder:dealer.bankAccountHolder??''})}>Add {dealer.name}’s bank details</button>}
  {bankForm&&dealer&&<Modal isOpen onClose={()=>setBankForm(null)} title={`${dealer.name} bank details`}><div className="space-y-3">
   {([['bankName','Bank name'],['bankAccountNumber','Account number'],['bankAccountHolder','Account holder']] as const).map(([key,label])=><label key={key} className="block text-sm text-gray-300">{label}<input className="input w-full rounded-lg p-2 mt-1" value={bankForm[key]} disabled={bankSaving} onChange={e=>setBankForm({...bankForm,[key]:e.target.value})}/></label>)}
   <button type="button" className="btn-gold rounded-lg px-3 py-2 text-sm disabled:opacity-40" disabled={bankSaving||!bankForm.bankName.trim()||!bankForm.bankAccountNumber.trim()||!bankForm.bankAccountHolder.trim()} onClick={async()=>{setBankSaving(true);try{await useStore.getState().updateDealer(dealer.id,{bankName:bankForm.bankName.trim(),bankAccountNumber:bankForm.bankAccountNumber.trim(),bankAccountHolder:bankForm.bankAccountHolder.trim()});setBankForm(null);await check();}catch(e){setBankForm(null);setError(e instanceof Error?e.message:'Could not save the dealer bank details.');}finally{setBankSaving(false);}}}>{bankSaving?'Saving…':'Save and check the numbers'}</button>
  </div></Modal>}
  <PendingSaves pending={pending} busy={act.busy} onRetry={slot=>void act.retry<ConsignmentSnapshot>(slot).then(apply)} onDiscard={act.discard}/>
  {query.loading&&!data&&<p className="text-gray-400 text-sm">Loading the dealer deal…</p>}

  {/* Not opened yet: choose the final deal, then check the numbers and open it. */}
  {data&&!k&&<div className="space-y-3">
   {(onSaveTerms||papers)&&<div className="space-y-3">
    <div className="space-y-1.5">
     <p className="text-sm font-semibold text-white">Final deal with the dealer</p>
     {onSaveTerms?<div role="radiogroup" aria-label="Final deal with the dealer" className="cs-tabs w-fit max-w-full">
      {(['profit_split','fixed_amount'] as const).map(t=><button key={t} type="button" role="radio" aria-checked={dealType===t} className="cs-tab" onClick={()=>{setDealType(t);setPreview(null);}}>{t==='profit_split'?'Profit sharing':'Dealer take back'}</button>)}
     </div>:<p className="text-sm text-gray-200">{dealType==='profit_split'?'Profit sharing':'Dealer take back'}</p>}
     <p className="text-xs text-gray-400">{dealType==='profit_split'?'The dealer gets the purchase price back plus their share of the net profit. They also share any loss.':'The dealer takes back a fixed amount. We keep the rest and pay all the car’s costs.'}</p>
    </div>
    {dealType==='profit_split'?<div className="grid gap-2 sm:grid-cols-2 items-end">
     <label className="block"><span className="cs-label">Dealer’s share of the net profit (%)</span><input type="number" min="0" max="100" step="0.01" className="input block w-full rounded-xl px-3 py-2 mt-1 text-sm" disabled={!onSaveTerms} value={share} onChange={e=>{setShare(e.target.value);setPreview(null);}}/></label>
     {cell('Purchase price back to the dealer',car.purchasePrice>0?formatCents(Math.round(car.purchasePrice*100)):'Not set')}
    </div>
    :<label className="block"><span className="cs-label">Dealer takes back (RM)</span><input type="text" inputMode="decimal" className="input block w-full sm:w-52 rounded-xl px-3 py-2 mt-1 text-sm" disabled={!onSaveTerms} value={takeBack} onChange={e=>{setTakeBack(e.target.value);setPreview(null);}}/></label>}
    {dealType==='profit_split'&&!(car.purchasePrice>0)&&<p className="text-xs text-[#F3C969]">This car has no purchase price yet, so the dealer’s money back shows as RM 0. Add it in Edit car.</p>}
    {onSaveTerms&&!choiceSaved&&<div className="cs-row cs-warn flex flex-wrap items-center gap-3">
     <p className="flex-1 min-w-[200px] text-sm text-white">{choice?'Not saved yet. Save it as this car’s final deal, then check the numbers.':dealType==='profit_split'?'Enter a share from 0 to 100.':'Enter the amount the dealer takes back.'}</p>
     <button type="button" className="cs-btn-gold" disabled={!choice||savingTerms} onClick={()=>void saveChoice()}>{savingTerms?'Saving…':'Save the final deal'}</button>
    </div>}
    {termsError&&<p role="alert" className="text-sm text-red-300">{termsError}</p>}
    {paperRow(choice,choiceSaved?'Papers for the dealer:':'Papers for the dealer (with the deal above, not saved yet):')}
   </div>}
   <p className="text-sm text-gray-300">{director?'When the deal is right, check the numbers, then open the deal. Opening only records what was agreed. No bank money moves. After that, the customer’s money can be recorded while the car’s bills are checked.':'The Director opens the dealer deal here.'}</p>
   {director&&<>
    {!onSaveTerms&&!papers&&car.consignment?.terms==='profit_split'&&<label className="block"><span className="cs-label">Dealer’s share of the net profit (%)</span><input type="number" min="0" max="100" step="0.01" className="input block w-full sm:w-52 rounded-xl px-3 py-2 mt-1 text-sm" value={share} onChange={e=>{setShare(e.target.value);setPreview(null);}}/></label>}
    <button type="button" className="cs-btn" disabled={busy||(!!onSaveTerms&&!choiceSaved)} onClick={()=>void check()}>{preview?'Check again':'Check the numbers'}</button>
    {preview&&<div className="cs-row space-y-2">
     <p className="text-sm font-semibold text-white">The deal you are opening</p>
     {fact('Dealer',preview.dealer.name)}
     {fact('Deal',preview.terms==='profit_split'?`${(preview.dealerBasisPoints??0)/100}% of the net profit · shares any loss`:'Fixed amount')}
     {fact('Dealer’s bank',`${preview.dealer.bankName} · ending ${preview.dealer.accountNumber?.slice(-4)} · ${preview.dealer.accountHolder}`)}
     <div className="border-t border-white/[0.07] pt-2 space-y-2">
      {fact('Customer invoice',formatCents(preview.revenueCents))}
      {fact('Bank loan',formatCents(preview.loanCents))}
      {(preview.tradeInCents??0)>0&&fact('Trade-in',formatCents(preview.tradeInCents??0))}
      {(preview.tradeInLenderCents??0)>0&&<p className="text-xs text-gray-400">Trade-in price {formatCents(preview.tradeInPriceCents??0)} less the customer’s old loan {formatCents(preview.tradeInLenderCents??0)}.</p>}
      {fact('Customer still pays',formatCents(Math.max(0,preview.revenueCents-preview.loanCents-(preview.tradeInCents??0))),true)}
      {preview.lenderCents>0&&fact('Old loan on this car to settle',formatCents(preview.lenderCents))}
     </div>
     <button type="button" className="cs-btn-gold" disabled={busy} onClick={()=>setConfirm('open')}>Open this deal</button>
    </div>}
   </>}
  </div>}

  {/* Opened: who, what deal, where it stands. */}
  {k&&<>
   <div className="grid gap-2 sm:grid-cols-3">
    {cell('Dealer',<span className="block truncate">{k.dealer.name}</span>)}
    {cell('Deal',k.terms==='profit_split'?`${(k.dealer_basis_points??0)/100}% of the net profit`:`Fixed ${formatCents(k.fixed_cents)}`,k.terms==='profit_split'?'Shares any loss too':'Same amount, profit or loss')}
    {cell('Status',k.approved_at?<span className="cs-chip cs-chip-green">Approved</span>:<span className="cs-chip cs-chip-gold">Bills being checked</span>)}
   </div>
   <div className="text-xs text-gray-400 space-y-0.5">
    <p>Dealer’s bank: {k.dealer.bankName} · ending {k.dealer.accountNumber?.slice(-4)} · {k.dealer.accountHolder}{data?.tradeIn?` · Trade-in ${formatCents(data.tradeIn.creditCents)}`:''}</p>
    <p>Opened by {data?.openedByName||'Director'} · {when(k.opened_at)}{k.approved_at?` · Approved by ${data?.approvedByName||'Director'} · ${when(k.approved_at)}`:''}</p>
   </div>
   {!k.approved_at&&<p className="text-sm text-[#F3C969]">The car’s bills are still being checked. Customer money that comes in is held until the dealer amount is approved.</p>}

   {data?.reviewIssue&&<p className="text-sm text-[#F3C969]">{consignmentReviewMessage(data.reviewIssue)}</p>}
   {review&&<div className="grid grid-cols-2 gap-2">
    {cell('Car costs',formatCents(review.costCents))}
    {cell('Company profit / loss',formatCents(review.companyResultCents))}
    {cell('Dealer receives',<span className="font-semibold text-[#F6DA84]">{formatCents(review.dealerPayableCents)}</span>)}
    {cell('Dealer owes us',formatCents(review.dealerOwesCompanyCents))}
   </div>}

   {director&&!k.approved_at&&data?.review&&<div className="cs-row cs-warn space-y-2.5">
    <p className="text-sm font-semibold text-white">Approve what the dealer receives</p>
    <label className="flex items-start gap-2.5 text-sm text-gray-200"><input type="checkbox" className="mt-0.5 w-4 h-4 accent-[#EAB820] flex-shrink-0" checked={costsConfirmed} onChange={e=>setCostsConfirmed(e.target.checked)}/>All the car’s bills are recorded and checked.</label>
    {noAgreement&&<label className="flex items-start gap-2.5 text-sm text-gray-200"><input type="checkbox" className="mt-0.5 w-4 h-4 accent-[#EAB820] flex-shrink-0" checked={agreementLater} onChange={e=>setAgreementLater(e.target.checked)}/>No dealer agreement yet. Approve now; the admin uploads it later.</label>}
    <p className="text-xs text-gray-400">Missing invoices don’t stop the approval. They stay on the missing-documents list.</p>
    <button type="button" className="cs-btn-gold" disabled={!costsConfirmed||busy||noAgreement&&!agreementLater} onClick={()=>setConfirm('approve')}>Approve dealer amount</button>
   </div>}

   <div className="cs-row space-y-2">
    <p className="text-sm font-semibold text-white">Dealer agreement</p>
    {(data?.documents??[]).length===0&&<p className="text-xs text-gray-400">Not uploaded yet.</p>}
    {(data?.documents??[]).map(doc=><div key={doc.id} className="flex items-center justify-between gap-3"><span className="text-sm text-gray-200 min-w-0 truncate">{doc.name}{doc.currentTerms===false?' · earlier terms':''}</span><button type="button" className={small} onClick={async()=>{try{const r=await consignmentRequest<{url:string}>('open_document',{documentId:doc.id});if(useStore.getState().currentUser?.id===actorId)setAgreementLink(r.url);}catch(e){setError(e instanceof Error?e.message:'Could not open the agreement.');}}}>Open</button></div>)}
    {agreementLink&&<a href={agreementLink} target="_blank" rel="noopener noreferrer" className="text-sm text-[#F2CF5B] underline">View the agreement</a>}
    {data?.agreementToFollow&&<p className="text-xs text-[#F3C969]">Approved without the agreement by {data.agreementToFollow.approvedByName||'Director'}. The admin can upload it here.</p>}
    {data?.agreementReviewRequired&&(data.corrections?.length??0)>0&&<p className="text-xs text-[#F3C969]">The terms changed. Upload the new dealer agreement before approving.</p>}
    {canUpload&&(!k.approved_at||!!data?.agreementToFollow)&&<div className="flex flex-wrap items-center gap-2 pt-1">
     <label className="cs-btn cursor-pointer focus-within:ring-2 focus-within:ring-[#F7D96A] max-w-full"><input type="file" accept="image/png,image/jpeg,application/pdf" className="sr-only" disabled={uploading} onChange={e=>setFile(e.target.files?.[0]??null)}/><span className="truncate">{file?file.name:'Choose the agreement (PDF or photo)'}</span></label>
     <button type="button" className="cs-btn-gold" disabled={!file||uploading} onClick={()=>void upload()}>{uploading?'Uploading…':'Upload'}</button>
    </div>}
   </div>

   {rows.length>0&&<div className="space-y-2">
    <p className="text-sm font-semibold text-white pt-1">Money and bills on this deal</p>
    {rows.map(p=>{
     const inbound=INBOUND.includes(p.type),left=paymentBalanceCents(p);
     const canPay=director&&!p.obligationReplaced&&p.status==='pending'&&left>0&&(inbound||!!k.approved_at||p.id===k.lender_payment_id||p.type==='customer_refund');
     const canFix=director&&['repair','misc_cost'].includes(p.type)&&(k.approved_at?data?.approvedBillTotals?.some(t=>t.familyPaymentIds.includes(p.id)):p.status==='pending'&&(p.bankPaidCents??0)===0);
     return <div key={p.id} className="cs-row space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
       <div className="min-w-0"><p className="text-sm text-white truncate">{PAY_LABEL[p.type]??p.type.split('_').join(' ')}</p><p className="text-xs text-gray-400 truncate">{p.recipientName}</p></div>
       <span className="flex items-center gap-2"><span className="cs-num text-sm font-semibold text-white">{formatCents(Math.round(p.amount*100))}</span>
        {p.obligationReplaced?<span className="cs-chip cs-chip-grey">Earlier agreement · paid {formatCents(p.bankPaidCents??0)}</span>
         :p.status==='transferred'||left===0?<span className="cs-chip cs-chip-green">{inbound?'Received':'Paid'}</span>
         :<span className="cs-chip cs-chip-gold">{formatCents(left)} {inbound?'to come':'to pay'}</span>}</span>
      </div>
      <div className="flex flex-wrap gap-2">
       {canPay&&<button type="button" className="cs-btn-gold !min-h-[34px] !px-3 !text-[13px]" onClick={()=>inbound?setReceipt(p):setPayment(p)}>{inbound?'Record money received':'Record payment'}</button>}
       <button type="button" className={small} onClick={()=>setDocumentPayment(p.id)}>Invoices & receipts</button>
       {canFix&&<button type="button" className={small} onClick={()=>{setBillPreview(null);setBillForm({payment:p,amount:String(k.approved_at?(data?.approvedBillTotals?.find(t=>t.familyPaymentIds.includes(p.id))?.totalCents??p.amount*100)/100:p.amount),reason:'',invoice:''});}}>{k.approved_at?'Adjust approved bill':'Correct bill'}</button>}
      </div>
     </div>;})}
   </div>}

   {paperRow(lockedDeal,'Papers for the dealer:')}
   {director&&!k.approved_at&&<div>
    <button type="button" className={linkBtn} onClick={()=>{setCorrecting(!correcting);setCorrectedValue(String(k.terms==='profit_split'?(k.dealer_basis_points??0)/100:k.fixed_cents/100));}}>{correcting?'Close':'Correct the dealer terms'}</button>
    {correcting&&<div className="cs-row space-y-2 mt-1">
     <label className="block"><span className="cs-label">{k.terms==='profit_split'?'Dealer share (%)':'Fixed dealer amount (RM)'}</span><input className="input block w-full sm:w-52 rounded-xl px-3 py-2 mt-1 text-sm" type="number" min="0" step="0.01" value={correctedValue} onChange={e=>setCorrectedValue(e.target.value)}/></label>
     <label className="block"><span className="cs-label">Why (at least 5 letters)</span><textarea className="input block w-full rounded-xl px-3 py-2 mt-1 text-sm" maxLength={1000} value={correctionReason} onChange={e=>setCorrectionReason(e.target.value)}/></label>
     <button type="button" className="cs-btn" disabled={busy||correctionReason.trim().length<5||!data?.termsRevision||!correctionValid} onClick={()=>setConfirm('correct_terms')}>Check the correction</button>
    </div>}
   </div>}
   {director&&k.approved_at&&<div>
    <button type="button" className={linkBtn} onClick={()=>setAmending(!amending)}>{amending?'Close':'Change the approved amount'}</button>
    {amending&&data&&<ConsignmentSettlementAdjustment data={data} actorId={actorId} onDocumentsChanged={()=>void query.reload()} busy={busy} onSave={async body=>{const saved=await act.run<ConsignmentSnapshot>(slotPrefix+'adjust_settlement','adjust_settlement',{scope:'consignment_finance',...body},'Amend approved settlement');await apply(saved);if(saved)setAmending(false);return !!saved;}}/>}
   </div>}
  </>}

  {history.length>0&&<details className="cs-row">
   <summary className="text-sm text-gray-300 cursor-pointer min-h-[28px]">Changes made ({history.length})</summary>
   <div className="space-y-3 mt-2">{history}</div>
  </details>}
  <button type="button" className="text-xs text-gray-400 hover:text-white min-h-[32px]" onClick={()=>void query.reload()}>Refresh the dealer deal</button>

  {billForm&&<Modal isOpen onClose={()=>setBillForm(null)} title={k?.approved_at?"Adjust approved bill":"Correct unpaid bill"} maxWidth="max-w-lg"><div className="space-y-3"><p className="text-sm text-gray-300">{billForm.payment.recipientName} · Current amount {formatCents(billForm.payment.amount*100)}</p><label className="block text-sm text-gray-300">Correct amount (RM)<input type="number" min="0.01" step="0.01" className="input block w-full p-2" value={billForm.amount} onChange={e=>{setBillPreview(null);setBillForm({...billForm,amount:e.target.value});}}/></label><label className="block text-sm text-gray-300">Supporting invoice<select className="input block w-full p-2" value={billForm.invoice} onChange={e=>{setBillPreview(null);setBillForm({...billForm,invoice:e.target.value});}}><option value="">Choose uploaded invoice</option>{billInvoices.map(d=><option key={d.documentId} value={d.documentId}>{d.name}</option>)}</select></label><p className="text-xs text-gray-400">{k?.approved_at?'For an approved bill, upload the corrected invoice or supplier credit note under Invoices & receipts first.':'If missing, close this window and upload the invoice under Invoices & receipts.'}</p><label className="block text-sm text-gray-300">Reason for bill correction<textarea className="input block w-full p-2" maxLength={1000} value={billForm.reason} onChange={e=>{setBillPreview(null);setBillForm({...billForm,reason:e.target.value});}}/></label>{act.error&&<p role="alert" className="text-red-400 text-sm">{act.error.message}</p>}<button type="button" className="btn-gold rounded-lg p-2 text-sm" disabled={billReviewBusy||busy||!data?.billRevision||!billForm.invoice||billForm.reason.trim().length<5||parseRinggit(billForm.amount)===null||parseRinggit(billForm.amount)===(k?.approved_at?billFamily?.totalCents:Math.round(billForm.payment.amount*100))} onClick={()=>void reviewBill()}>{billReviewBusy?'Checking…':k?.approved_at?'Review bill adjustment':'Review bill correction'}</button>{error&&<p role="alert" className="text-red-400 text-sm">{error}</p>}{billPreview&&<div className="text-sm text-gray-300 space-y-1"><p>Supplier still to pay: {formatCents(billPreview.supplier?.payableCents)}</p><p>Supplier owes back: {formatCents(billPreview.supplier?.receivableCents)}</p><p>Revised car costs: {formatCents(billPreview.after.costCents)}</p><p>Revised company profit / loss: {formatCents(billPreview.after.companyResultCents)}</p><button type="button" className="btn-gold rounded-lg px-3 py-2" disabled={!!act.busy} onClick={()=>setConfirm('correct_bill')}>Confirm bill adjustment</button></div>}</div></Modal>}
  {documentPayment&&<CompanyPaymentDocuments paymentId={documentPayment} onClose={()=>{setDocumentPayment('');void query.reload();}}/>}
  {receipt&&<CompanyBankReceiptDialog key={actorId+':'+receipt.id} payment={receipt} actorId={actorId} onClose={()=>{setReceipt(null);void query.reload();}}/>}
  {payment&&<CompanyBankPaymentDialog key={actorId+':'+payment.id} payments={[payment]} actorId={actorId} onClose={()=>{setPayment(null);void query.reload();}}/>}
  <ConfirmSheet isOpen={confirm!==null} onClose={()=>setConfirm(null)} title={confirm==='correct_bill'?(k?.approved_at?'Adjust this approved bill?':'Correct this unpaid bill?'):confirm==='correct_terms'?'Correct these dealer terms?':confirm==='open'?'Open this dealer deal?':'Approve the dealer amount?'} variant="warning" message={confirm==='correct_bill'?(k?.approved_at?'The original bill and bank payments stay in history. This records the revised car cost, supplier balance and profit shares. A refund only changes bank money when separately recorded with proof.':'The old bill values, selected invoice and your reason stay in the history. Only the unpaid bill and matching car cost change. No bank money moves.'):confirm==='correct_terms'?'The old terms and your reason will stay in the history. Upload a new dealer agreement before approval. This does not move bank money.':confirm==='open'?(preview?.tradeInCents?'The agreed customer invoice, trade-in credit, dealer terms and lender balance will be recorded. No bank money moves at this step.':'The agreed customer invoice, dealer terms and lender balance will be recorded. No bank money moves at this step.'):'This saves the checked car costs and agreed dealer balance. Future changes need a reviewed correction. No bank money moves at this step.'} confirmLabel={confirm==='correct_bill'?(k?.approved_at?'Save bill adjustment':'Save bill correction'):confirm==='correct_terms'?'Save correction':confirm==='open'?'Open deal':'Approve settlement'} onConfirm={()=>{const action=confirm;setConfirm(null);if(action)void mutate(action);}}/>
 </section>;
}

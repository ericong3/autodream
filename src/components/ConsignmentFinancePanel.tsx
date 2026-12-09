import {useRef,useEffect,useState,type ReactNode} from 'react';
import {Download,Paperclip} from 'lucide-react';
import {rowToPayment,useStore} from '../store';
import type {Car,Payment} from '../types';
import {consignmentRequest,consignmentReviewMessage,type ConsignmentSnapshot,type ConsignmentOpenPreview,type ConsignmentAdjustmentPreview} from '../lib/consignmentFinance';
import {useInvestorQuery,useInvestorAction,prepareProof,formatCents,parseRinggit} from '../lib/investorFinance';
import {consignmentBasisPoints,settleIncomingConsignment} from '../../shared/consignmentRules.mjs';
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
export default function ConsignmentFinancePanel({car,actorId,role,embedded=false,papers,onSaveTerms,costsCents,saleCents,fixBill}:{car:Car;actorId:string;role:string;embedded?:boolean;
 /** Open "Correct bill" for this bill (asked from the Bills step); n changes on every ask. */
 fixBill?:{id:string;n:number};
 /** The car's costs known so far (repairs, misc, charges, commissions), so the box can show what the dealer gets. */
 costsCents?:number;
 /** What the car sold for (deal price plus add-ons), for the numbers shown before the deal is opened. */
 saleCents?:number;
 /** The dealer's papers (settlement receipt, take-in summary) for a given deal. */
 papers?:{busy:'settlement'|'summary'|null;make:(kind:'settlement'|'summary',deal:DealTerms)=>void};
 /** Saves the chosen final deal on the car (Director, before the deal is opened). */
 onSaveTerms?:(deal:DealTerms)=>Promise<void>}){
 const director=role==='director',canUpload=director||role==='admin';
 const query=useInvestorQuery<ConsignmentSnapshot>(`consignment:${actorId}:${role}:${car.id}`,()=>consignmentRequest('snapshot',{carId:car.id}));
 const act=useInvestorAction(actorId),[share,setShare]=useState(String(car.consignment?.splitPercent??50)),[preview,setPreview]=useState<ConsignmentOpenPreview|null>(null),[file,setFile]=useState<File|null>(null),[uploading,setUploading]=useState(false),[error,setError]=useState(''),[costsConfirmed,setCostsConfirmed]=useState(false),[agreementLater,setAgreementLater]=useState(false),[confirm,setConfirm]=useState<'open'|'approve'|'correct_terms'|'correct_bill'|'undo_approve'|null>(null),[documentPayment,setDocumentPayment]=useState(''),[receipt,setReceipt]=useState<Payment|null>(null),[payment,setPayment]=useState<Payment|null>(null),[agreementLink,setAgreementLink]=useState('');
 const [amending,setAmending]=useState(false);
 const [billPreview,setBillPreview]=useState<ConsignmentAdjustmentPreview|null>(null),[billReviewBusy,setBillReviewBusy]=useState(false);
 const [billForm,setBillForm]=useState<{payment:Payment;amount:string;reason:string;invoice:string}|null>(null);
 const [pickTerms,setPickTerms]=useState<'fixed_amount'|'profit_split'|null>(null),[redo,setRedo]=useState(false),[priceValue,setPriceValue]=useState('');
 const [correcting,setCorrecting]=useState(false),[correctedValue,setCorrectedValue]=useState(''),[correctionReason,setCorrectionReason]=useState('');
 // The deal review matches the dealer by id or name (case-insensitive), same as the server.
 const dealerKey=car.consignment?.dealer?.trim().toLowerCase()??'',dealer=useStore(s=>s.dealers.find(d=>d.id===car.consignment?.dealer||d.name.trim().toLowerCase()===dealerKey));
 const [bankForm,setBankForm]=useState<{bankName:string;bankAccountNumber:string;bankAccountHolder:string}|null>(null),[bankSaving,setBankSaving]=useState(false);
 const data=query.data,k=data?.case,review=k?.settlement??data?.review;
 useEffect(()=>{setCostsConfirmed(false);setAgreementLater(false);setConfirm(current=>current==='approve'?null:current);},[data?.review?.sourceRevision]);
 const noAgreement=!data?.documents?.length||data.agreementReviewRequired===true;
 useEffect(()=>{setConfirm(current=>current==='correct_terms'?null:current);setCorrecting(false);},[data?.termsRevision]);
 let correctionValid=false;try{correctionValid=correctedValue.trim()!==''&&((pickTerms??k?.terms)==='profit_split'?Number.isFinite(consignmentBasisPoints(Number(correctedValue))):parseRinggit(correctedValue)!==null);}catch{/* Invalid input remains unsaveable. */}
 useEffect(()=>{setBillPreview(null);setBillForm(null);setConfirm(current=>current==='correct_bill'?null:current);},[data?.billRevision]);
 const slotPrefix=`consignment:${car.id}:`,pending=act.pending.filter(p=>p.slot.startsWith(slotPrefix));
 const apply=async(saved:ConsignmentSnapshot|null)=>{
  if(!saved||useStore.getState().currentUser?.id!==actorId)return;
  useStore.getState().applyCompanyBankPayment(actorId,{payments:saved.payments??[],journals:saved.journals??[],...(saved.repairs?{repairs:saved.repairs}:{}),...(saved.car?{car:saved.car}:{})});setPreview(null);setCostsConfirmed(false);await query.reload();
 };
 const check=async()=>{setError('');try{const dealerBasisPoints=car.consignment?.terms==='profit_split'?consignmentBasisPoints(Number(share)):undefined;const r=await consignmentRequest<{preview:ConsignmentOpenPreview}>('preview_open',{carId:car.id,...(dealerBasisPoints!==undefined?{dealerBasisPoints}:{})});if(useStore.getState().currentUser?.id===actorId){setPreview(r.preview);return true;}return false;}catch(e){setError(e instanceof Error?e.message:'Could not load this deal.');return false;}};
 const mutate=async(action:'open'|'approve'|'correct_terms'|'correct_bill'|'undo_approve')=>{
  if(action==='undo_approve'&&k?.approved_at){const saved=await act.run<ConsignmentSnapshot>(slotPrefix+'undo_approve','undo_approve',{scope:'consignment_finance',carId:car.id},'Undo dealer deal');await apply(saved);if(saved){setPickTerms(null);setRedo(true);setPriceValue('');}return;}
  if(action==='correct_bill'&&billForm&&data?.billRevision){if(k?.approved_at&&!billPreview)return;const billAction=k?.approved_at?'adjust_approved_bill':'correct_bill';const saved=await act.run<ConsignmentSnapshot>(slotPrefix+billAction,billAction,{scope:'consignment_finance',carId:car.id,paymentId:billForm.payment.id,amountCents:parseRinggit(billForm.amount),invoiceDocumentId:billForm.invoice,reason:billForm.reason,expectedRevision:k?.approved_at?billPreview?.sourceRevision:data.billRevision},'Correct unpaid car bill');await apply(saved);if(saved)setBillForm(null);}
  if(action==='correct_terms'&&k&&data?.termsRevision){const t=pickTerms??k.terms,corrected={...(t==='profit_split'?{dealerBasisPoints:consignmentBasisPoints(Number(correctedValue))}:{fixedAmountCents:parseRinggit(correctedValue)}),...(t!==k.terms?{terms:t}:{})};const saved=await act.run<ConsignmentSnapshot>(slotPrefix+'correct_terms','correct_terms',{scope:'consignment_finance',carId:car.id,expectedRevision:data.termsRevision,reason:correctionReason,...corrected},'Correct dealer terms');await apply(saved);if(saved){setCorrecting(false);setCorrectionReason('');setPickTerms(null);}}
  if(action==='open'&&!preview){await openFromProjection();return;}
  if(action==='open'&&preview)await apply(await act.run<ConsignmentSnapshot>(slotPrefix+'open','open',{scope:'consignment_finance',carId:car.id,...(preview.dealerBasisPoints!==null?{dealerBasisPoints:preview.dealerBasisPoints}:{}),expectedRevision:preview.sourceRevision},'Open consignment deal'));
  if(action==='approve'&&data?.review&&costsConfirmed)await apply(await act.run<ConsignmentSnapshot>(slotPrefix+'approve','approve',{scope:'consignment_finance',carId:car.id,expectedRevision:data.review.sourceRevision,costsConfirmed:true,...(noAgreement&&agreementLater?{documentsToFollow:true}:{})},'Approve dealer settlement'));
 };
 const upload=async(picked?:File)=>{const f=picked??file;if(!f)return;setUploading(true);setError('');try{const proof=await prepareProof(f);if(useStore.getState().currentUser?.id!==actorId)return;await consignmentRequest('upload',{carId:car.id,...proof});if(useStore.getState().currentUser?.id===actorId){setFile(null);await query.reload();}}catch(e){setError(e instanceof Error?e.message:'Could not upload the agreement.');}finally{setUploading(false);}};
 const reviewBill=async()=>{if(!billForm)return;if(!k?.approved_at){setConfirm('correct_bill');return;}setBillReviewBusy(true);setError('');try{const r=await consignmentRequest<{preview:ConsignmentAdjustmentPreview}>('preview_bill_adjustment',{carId:car.id,paymentId:billForm.payment.id,amountCents:parseRinggit(billForm.amount),invoiceDocumentId:billForm.invoice,reason:billForm.reason});if(useStore.getState().currentUser?.id===actorId)setBillPreview(r.preview);}catch(e){setError(e instanceof Error?e.message:'Could not review the bill adjustment.');}finally{setBillReviewBusy(false);}};
 const billFamily=data?.approvedBillTotals?.find(t=>t.familyPaymentIds.includes(billForm?.payment.id??''));
 const billInvoices=k?.approved_at?(data?.supplierInvoices??[]).filter(d=>d.rootPaymentId===billFamily?.rootPaymentId):(data?.billInvoices??[]).filter(d=>d.paymentId===billForm?.payment.id);
 const rows=(data?.payments??[]).map(rowToPayment);
 // The deal amount box on the Dealer approved step starts at the current terms.
 const currentTermsValue=k?String(k.terms==='profit_split'?(k.dealer_basis_points??0)/100:k.fixed_cents/100):'';
 useEffect(()=>{if(embedded){setCorrectedValue(currentTermsValue);setCorrectionReason('');setPickTerms(null);}},[embedded,currentTermsValue,k?.terms]);
 const editTerms=pickTerms??k?.terms;
 const canFixBill=(p:Payment)=>director&&!!k&&['repair','misc_cost'].includes(p.type)&&(k.approved_at?!!data?.approvedBillTotals?.some(t=>t.familyPaymentIds.includes(p.id)):p.status==='pending'&&(p.bankPaidCents??0)===0);
 const openBillFix=(p:Payment)=>{setBillPreview(null);setBillForm({payment:p,amount:String(k?.approved_at?(data?.approvedBillTotals?.find(t=>t.familyPaymentIds.includes(p.id))?.totalCents??p.amount*100)/100:p.amount),reason:'',invoice:''});};
 // A bill picked on the Bills step: open its correction here once the deal has loaded.
 const askedFix=useRef(0);
 useEffect(()=>{
  if(!fixBill||!data||askedFix.current===fixBill.n)return;askedFix.current=fixBill.n;
  const p=rows.find(r=>r.id===fixBill.id);
  if(p&&canFixBill(p))openBillFix(p);else setError(k?'This bill is paid or not part of the dealer deal, so it cannot be corrected.':'Open the dealer deal first.');
 // eslint-disable-next-line react-hooks/exhaustive-deps
 },[fixBill,data]);
 const busy=!!act.busy||pending.length>0;
 // Undo deal: approved, and nothing paid to or from the dealer yet.
 const dealerUnpaid=!!k?.approved_at&&!(data?.settlementAdjustments?.length)&&[k.dealer_payment_id,k.recovery_payment_id].filter(Boolean).every(id=>{const row=(data?.payments??[]).find(p=>p.id===id);return !row||row.status==='pending'&&!Number(row.bank_paid_cents??0);});

 // Small building blocks in the sold-car page style (carSummary.css).
 const fact=(label:string,value:ReactNode,strong=false)=><div className="flex justify-between gap-3 text-sm"><span className="text-gray-400">{label}</span><span className={`cs-num text-right ${strong?'text-white font-semibold':'text-gray-200'}`}>{value}</span></div>;
 const cell=(label:string,value:ReactNode,sub?:string)=><div className="cs-cell"><p className="cs-label">{label}</p><div className="text-sm text-white mt-0.5 cs-num">{value}</div>{sub&&<p className="text-xs text-gray-400 mt-0.5">{sub}</p>}</div>;
 const linkBtn='text-sm text-[#F2CF5B] hover:underline min-h-[36px]';
 const small='cs-btn !min-h-[34px] !px-3 !text-[13px]';
 const history=[
  ...(k?[<div key="opened" className="text-sm text-gray-300 border-l-2 border-white/10 pl-3"><p className="text-white">Deal opened</p><p className="text-xs text-gray-500">{data?.openedByName||'Director'} · {when(k.opened_at)}</p></div>]:[]),
  ...(k?.approved_at?[<div key="approved" className="text-sm text-gray-300 border-l-2 border-white/10 pl-3"><p className="text-white">Dealer amount approved{data?.agreementToFollow?' · agreement to follow':''}</p><p className="text-xs text-gray-500">{data?.approvedByName||'Director'} · {when(k.approved_at)}</p></div>]:[]),
  ...(k?(data?.corrections??[]).map(entry=><div key={'t'+entry.id} className="text-sm text-gray-300 border-l-2 border-white/10 pl-3"><p className="text-white">Dealer terms changed</p><p>{entry.before_terms.terms&&entry.before_terms.terms!==entry.after_terms.terms?(entry.after_terms.terms==='profit_split'?`Profit sharing ${(entry.after_terms.dealerBasisPoints??0)/100}%`:`Take back ${formatCents(entry.after_terms.fixedAmountCents)}`):k.terms==='profit_split'?`Dealer share ${(entry.before_terms.dealerBasisPoints??0)/100}% → ${(entry.after_terms.dealerBasisPoints??0)/100}%`:`Fixed amount ${formatCents(entry.before_terms.fixedAmountCents)} → ${formatCents(entry.after_terms.fixedAmountCents)}`}</p><p className="text-gray-400">{entry.reason}</p><p className="text-xs text-gray-500">{entry.actorName} · {when(entry.created_at)}</p></div>):[]),
  ...(data?.settlementAdjustments??[]).map(a=><div key={'s'+a.id} className="text-sm text-gray-300 border-l-2 border-white/10 pl-3"><p className="text-white">Approved amount changed</p><p className="text-gray-400">{a.reason}</p><p className="text-xs text-gray-500">{a.actorName} · {when(a.created_at)}</p></div>),
  ...(data?.billCorrections??[]).map(entry=><div key={'b'+entry.id} className="text-sm text-gray-300 border-l-2 border-white/10 pl-3"><p className="text-white">Bill corrected: {formatCents(entry.before_payment.amount*100)} → {formatCents(entry.after_payment.amount*100)}</p><p className="text-gray-400">{entry.reason}</p><p className="text-xs text-gray-500">{entry.actorName} · {when(entry.created_at)}</p></div>),
 ];

 // The final deal chosen here. The papers follow it even before it is saved or the deal is opened.
 const savedTerms=car.consignment?.terms??'profit_split',savedTakeBack=car.consignment?.fixedAmount??car.purchasePrice??0;
 const [opening,setOpening]=useState(false);
 const [dealType,setDealType]=useState<'profit_split'|'fixed_amount'>(savedTerms),[takeBack,setTakeBack]=useState(savedTakeBack?String(savedTakeBack):''),[termsError,setTermsError]=useState('');
 useEffect(()=>{setDealType(savedTerms);setShare(String(car.consignment?.splitPercent??50));setTakeBack(savedTakeBack?String(savedTakeBack):'');setTermsError('');},[savedTerms,car.consignment?.splitPercent,savedTakeBack]);
 let shareValid=false;try{consignmentBasisPoints(Number(share));shareValid=share.trim()!=='';}catch{/* An invalid share stays unsaveable. */}
 const takeBackCents=parseRinggit(takeBack);
 const choice:DealTerms|null=dealType==='profit_split'?(shareValid?{terms:'profit_split',splitPercent:Number(share)}:null):(takeBackCents!==null&&takeBackCents>0?{terms:'fixed_amount',fixedAmount:takeBackCents/100}:null);
 const choiceSaved=dealType===savedTerms&&(dealType==='profit_split'?shareValid&&Number(share)===(car.consignment?.splitPercent??50):takeBackCents===Math.round(savedTakeBack*100));

 // Before opening: sold for, minus the purchase price (or take back) and the costs so far, then what the dealer gets and what we keep.
 // `baseC` is the purchase price for profit sharing, or the take-back amount.
 const dealBox=(terms:'profit_split'|'fixed_amount',saleC:number|undefined,baseC:number,bp:number|null,lenderC:number,actions:ReactNode)=>{
  if(saleC===undefined||costsCents===undefined||baseC<=0)return null;
  let d;try{d=settleIncomingConsignment({terms,capitalCents:baseC,netProfitCents:saleC-baseC-costsCents,lenderCents:lenderC,dealerBasisPoints:bp??undefined,fixedAmountCents:baseC});}catch{return null;}
  return <div className="cs-row space-y-2">
   <span className="cs-chip cs-chip-grey">Projection</span>
   {fact('Sold for',formatCents(saleC))}
   {fact(terms==='fixed_amount'?'Take back':'Purchase price',`− ${formatCents(baseC)}`)}
   {fact('Car costs so far',`− ${formatCents(costsCents)}`)}
   {terms==='profit_split'&&<div className="border-t border-white/10 pt-2 space-y-2">
    {fact(d.netProfitCents<0?'Loss':'Profit',formatCents(Math.abs(d.netProfitCents)),true)}
    {d.dealerProfitCents>0&&fact(`Dealer ${(bp??0)/100}%`,formatCents(d.dealerProfitCents))}
   </div>}
   <div className="grid grid-cols-2 gap-2 pt-1">
    {cell('Dealer gets',<span className="font-semibold text-[#F6DA84]">{formatCents(d.dealerGrossCents)}</span>)}
    {cell(d.companyResultCents<0?'We lose':'We keep',formatCents(Math.abs(d.companyResultCents)))}
   </div>
   {lenderC>0&&<>{fact('Dealer’s old loan paid off',`− ${formatCents(lenderC)}`)}{fact(d.dealerOwesCompanyCents>0?'Dealer owes us':'Paid to dealer',formatCents(d.dealerOwesCompanyCents||d.dealerPayableCents),true)}</>}
   {actions&&<div className="flex flex-wrap gap-2 pt-1">{actions}</div>}
  </div>;
 };
 // Open straight from the projection: save the chosen deal on the car if it changed, ask the server for the exact
 // numbers, and open when they match. If they differ, show the server's numbers instead and let the Director decide.
 const openFromProjection=async()=>{
  if(!choice)return;setOpening(true);setError('');setTermsError('');
  try{
   if(onSaveTerms&&!choiceSaved){try{await onSaveTerms(choice);}catch(e){setTermsError(e instanceof Error?e.message:'Could not save the deal.');return;}}
   const bp=choice.terms==='profit_split'?consignmentBasisPoints(choice.splitPercent??0):undefined;
   const r=await consignmentRequest<{preview:ConsignmentOpenPreview}>('preview_open',{carId:car.id,...(bp!==undefined?{dealerBasisPoints:bp}:{})});
   if(useStore.getState().currentUser?.id!==actorId)return;
   const p=r.preview,base=choice.terms==='fixed_amount'?Math.round((choice.fixedAmount??0)*100):Math.round(car.purchasePrice*100);
   const same=p.terms===choice.terms&&p.revenueCents===saleCents&&(p.terms==='fixed_amount'?p.fixedCents:p.capitalCents)===base&&(bp===undefined||p.dealerBasisPoints===bp)&&p.lenderCents===Math.round((car.settlementAmount??0)*100);
   if(!same){setPreview(p);return;}
   await apply(await act.run<ConsignmentSnapshot>(slotPrefix+'open','open',{scope:'consignment_finance',carId:car.id,...(p.dealerBasisPoints!==null?{dealerBasisPoints:p.dealerBasisPoints}:{}),expectedRevision:p.sourceRevision},'Open consignment deal'));
  }catch(e){setError(e instanceof Error?e.message:'Could not open this deal.');}
  finally{setOpening(false);}
 };
 const openBtn=<button type="button" className="cs-btn-gold" disabled={busy||opening||!choice} onClick={()=>setConfirm('open')}>{opening?'Opening…':'Open this deal'}</button>;
 let liveBox:ReactNode=null;
 if(choice){try{liveBox=dealBox(choice.terms,saleCents,choice.terms==='fixed_amount'?Math.round((choice.fixedAmount??0)*100):Math.round(car.purchasePrice*100),choice.terms==='profit_split'?consignmentBasisPoints(choice.splitPercent??0):null,Math.round((car.settlementAmount??0)*100),director?openBtn:null);}catch{liveBox=null;}}
 const lockedDeal:DealTerms|null=k?{terms:k.terms,splitPercent:(k.dealer_basis_points??0)/100,fixedAmount:k.fixed_cents/100}:null;
 const paperRow=(deal:DealTerms|null)=>papers?<div className="flex flex-wrap items-center gap-2">{(['settlement','summary'] as const).map(kind=><button key={kind} type="button" className={`${small} gap-1.5`} disabled={papers.busy!==null||!deal} onClick={()=>{if(deal)papers.make(kind,deal);}}><Download size={14}/>{papers.busy===kind?'Making the PDF…':kind==='settlement'?'Settlement receipt':'Take-in summary'}</button>)}</div>:null;

 return <section className={embedded?'space-y-3':'cs-page cs-glass p-4 sm:p-5 space-y-3'}>
  {!embedded&&<h3 className="text-white font-semibold">Dealer deal</h3>}
  {(error||act.error||query.error)&&<p role="alert" className="text-red-300 text-sm">{error||act.error?.message||query.error?.message}</p>}
  {director&&dealer&&error===DEALER_BANK_MISSING&&<button type="button" className="cs-btn-gold" onClick={()=>setBankForm({bankName:dealer.bankName??'',bankAccountNumber:dealer.bankAccountNumber??'',bankAccountHolder:dealer.bankAccountHolder??''})}>Add {dealer.name}’s bank details</button>}
  {bankForm&&dealer&&<Modal isOpen onClose={()=>setBankForm(null)} title={`${dealer.name} bank details`}><div className="space-y-3">
   {([['bankName','Bank name'],['bankAccountNumber','Account number'],['bankAccountHolder','Account holder']] as const).map(([key,label])=><label key={key} className="block text-sm text-gray-300">{label}<input className="input w-full rounded-lg p-2 mt-1" value={bankForm[key]} disabled={bankSaving} onChange={e=>setBankForm({...bankForm,[key]:e.target.value})}/></label>)}
   <button type="button" className="btn-gold rounded-lg px-3 py-2 text-sm disabled:opacity-40" disabled={bankSaving||!bankForm.bankName.trim()||!bankForm.bankAccountNumber.trim()||!bankForm.bankAccountHolder.trim()} onClick={async()=>{setBankSaving(true);try{await useStore.getState().updateDealer(dealer.id,{bankName:bankForm.bankName.trim(),bankAccountNumber:bankForm.bankAccountNumber.trim(),bankAccountHolder:bankForm.bankAccountHolder.trim()});setBankForm(null);await check();}catch(e){setBankForm(null);setError(e instanceof Error?e.message:'Could not save the dealer bank details.');}finally{setBankSaving(false);}}}>{bankSaving?'Saving…':'Save and check the numbers'}</button>
  </div></Modal>}
  <PendingSaves pending={pending} busy={act.busy} onRetry={slot=>void act.retry<ConsignmentSnapshot>(slot).then(apply)} onDiscard={act.discard}/>
  {query.loading&&!data&&<p className="text-gray-400 text-sm">Loading…</p>}

  {/* Not opened yet: pick the deal, see the numbers straight away, open it. */}
  {data&&!k&&<div className="space-y-3">
   {(onSaveTerms||papers)&&<>
    {onSaveTerms?<div role="radiogroup" aria-label="Deal" className="cs-tabs w-fit max-w-full">
     {(['profit_split','fixed_amount'] as const).map(t=><button key={t} type="button" role="radio" aria-checked={dealType===t} className="cs-tab" onClick={()=>{setDealType(t);setPreview(null);}}>{t==='profit_split'?'Profit sharing':'Take back'}</button>)}
    </div>:<p className="text-sm text-white">{dealType==='profit_split'?'Profit sharing':'Take back'}</p>}
    <div className="flex flex-wrap items-end gap-2">
     {dealType==='profit_split'
      ?<label className="block w-36"><span className="cs-label">Dealer share</span><span className="relative block mt-1"><input type="number" min="0" max="100" step="0.01" aria-label="Dealer share (%)" className="input block w-full rounded-xl pl-3 !pr-8 py-2 text-sm" disabled={!onSaveTerms} value={share} onChange={e=>{setShare(e.target.value);setPreview(null);}}/><span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">%</span></span></label>
      :<label className="block w-48"><span className="cs-label">Take back</span><span className="relative block mt-1"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">RM</span><input type="text" inputMode="decimal" aria-label="Take back (RM)" className="input block w-full rounded-xl !pl-11 pr-3 py-2 text-sm" disabled={!onSaveTerms} value={takeBack} onChange={e=>{setTakeBack(e.target.value);setPreview(null);}}/></span></label>}
     {dealType==='profit_split'&&<div className="cs-cell"><p className="cs-label">Purchase price</p><p className={`text-sm mt-0.5 cs-num ${car.purchasePrice>0?'text-white':'text-[#F3C969]'}`}>{car.purchasePrice>0?formatCents(Math.round(car.purchasePrice*100)):'Not set'}</p></div>}

    </div>
    {termsError&&<p role="alert" className="text-sm text-red-300">{termsError}</p>}
   </>}
   {!preview&&liveBox}
   {director&&<>
    {!onSaveTerms&&!papers&&car.consignment?.terms==='profit_split'&&<label className="block"><span className="cs-label">Dealer’s share of the net profit (%)</span><input type="number" min="0" max="100" step="0.01" className="input block w-full sm:w-52 rounded-xl px-3 py-2 mt-1 text-sm" value={share} onChange={e=>{setShare(e.target.value);setPreview(null);}}/></label>}
    {!preview&&!liveBox&&openBtn}
    {preview&&(dealBox(preview.terms,preview.revenueCents,preview.terms==='fixed_amount'?preview.fixedCents:preview.capitalCents,preview.dealerBasisPoints,preview.lenderCents,<>
     <button type="button" className="cs-btn-gold" disabled={busy} onClick={()=>setConfirm('open')}>Open this deal</button>
     <button type="button" className="cs-btn" onClick={()=>setPreview(null)}>Back</button>
    </>)??<div className="cs-row space-y-2">
      {fact('Customer invoice',formatCents(preview.revenueCents))}
      {fact('Bank loan',formatCents(preview.loanCents))}
      {(preview.tradeInCents??0)>0&&fact('Trade-in',formatCents(preview.tradeInCents??0))}
      {fact('Customer pays',formatCents(Math.max(0,preview.revenueCents-preview.loanCents-(preview.tradeInCents??0))),true)}
      {preview.lenderCents>0&&fact('Old loan to settle',formatCents(preview.lenderCents))}
      {fact('Dealer bank',`${preview.dealer.bankName} ···${preview.dealer.accountNumber?.slice(-4)}`)}
     <div className="flex flex-wrap gap-2 pt-1">
      <button type="button" className="cs-btn-gold" disabled={busy} onClick={()=>setConfirm('open')}>Open this deal</button>
      <button type="button" className="cs-btn" onClick={()=>setPreview(null)}>Back</button>
     </div>
    </div>)}
   </>}
   {paperRow(choice)}
   {!director&&<p className="text-sm text-gray-400">Waiting for the Director to open the deal.</p>}
  </div>}

  {/* Opened: the deal, the numbers, then what to do. */}
  {k&&<>
   {/* Dealer approved step (Director): the same screen as before opening. Undo this deal goes back to choosing; Open this deal saves it again. */}
   {embedded&&director?(()=>{
    const editing=redo&&!k.approved_at,t=editing?(editTerms??k.terms):k.terms,pv=priceValue||String(k.capital_cents/100);
    let base=t==='fixed_amount'?k.fixed_cents:k.capital_cents,bp:number|null=t==='profit_split'?k.dealer_basis_points:null,valid=true;
    if(editing){try{if(t==='fixed_amount'){const c=parseRinggit(correctedValue);if(c===null||c<=0)valid=false;else base=c;}else{bp=consignmentBasisPoints(Number(correctedValue));const c=parseRinggit(pv);if(c===null||c<=0)valid=false;else base=c;}}catch{valid=false;}}
    const changed=editing&&valid&&(t!==k.terms||(t==='fixed_amount'?base!==k.fixed_cents:bp!==k.dealer_basis_points||base!==k.capital_cents));
    const startEdit=()=>{setPickTerms(null);setCorrectedValue(k.terms==='profit_split'?String((k.dealer_basis_points??0)/100):String(k.fixed_cents/100));setPriceValue(String(k.capital_cents/100));setRedo(true);};
    // Switching tabs keeps the same purchase price / take back number.
    const pickTab=(tt:'fixed_amount'|'profit_split')=>{if(tt===t)return;if(tt==='profit_split'){setPriceValue(correctedValue);setCorrectedValue(String(k.dealer_basis_points!=null?k.dealer_basis_points/100:car.consignment?.splitPercent??50));}else setCorrectedValue(pv);setPickTerms(tt===k.terms?null:tt);};
    const openAgain=async()=>{if(!changed){setRedo(false);return;}if(!data?.termsRevision)return;const saved=await act.run<ConsignmentSnapshot>(slotPrefix+'set_terms','set_terms',{scope:'consignment_finance',carId:car.id,expectedRevision:data.termsRevision,terms:t,...(t==='profit_split'?{dealerBasisPoints:bp,capitalCents:base}:{fixedAmountCents:base})},'Save dealer deal');await apply(saved);if(saved){setPickTerms(null);setRedo(false);}};
    const canUndo=!k.approved_at||dealerUnpaid;
    const actions=editing?<>
     <button type="button" className="cs-btn-gold" disabled={busy||!valid||!data?.termsRevision} onClick={()=>void openAgain()}>Open this deal</button>
     <button type="button" className="cs-btn" disabled={busy} onClick={()=>{setPickTerms(null);setRedo(false);}}>Cancel</button>
    </>:canUndo?<button type="button" className="cs-btn" disabled={busy} onClick={()=>{if(k.approved_at)setConfirm('undo_approve');else startEdit();}}>Undo this deal</button>:null;
    const box=valid?dealBox(t,saleCents,base,bp,k.lender_cents,actions):null;
    const rmBox=(label:string,value:string,onChange:(v:string)=>void)=><label className="block w-48"><span className="cs-label">{label}</span><span className="relative block mt-1"><span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">RM</span><input type="text" inputMode="decimal" aria-label={label+' (RM)'} readOnly={!editing} className={`input block w-full rounded-xl !pl-11 pr-3 py-2 text-sm ${editing?'':'opacity-80'}`} value={value} onChange={e=>onChange(e.target.value)}/></span></label>;
    return <div className="space-y-3">
     <div role="tablist" aria-label="Dealer deal" className="cs-tabs w-fit max-w-full">
      {([['profit_split','Profit sharing'],['fixed_amount','Take back']] as const).map(([tt,label])=><button key={tt} type="button" role="tab" aria-selected={t===tt} className="cs-tab" disabled={!editing||busy} onClick={()=>pickTab(tt)}>{label}</button>)}
     </div>
     <div className="flex flex-wrap items-end gap-2">
      {t==='profit_split'?<>
       <label className="block w-36"><span className="cs-label">Dealer share</span><span className="relative block mt-1"><input type="text" inputMode="decimal" aria-label="Dealer share (%)" readOnly={!editing} className={`input block w-full rounded-xl pl-3 !pr-8 py-2 text-sm ${editing?'':'opacity-80'}`} value={editing?correctedValue:String((k.dealer_basis_points??0)/100)} onChange={e=>setCorrectedValue(e.target.value)}/><span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm text-gray-400 pointer-events-none">%</span></span></label>
       {rmBox('Purchase price',editing?pv:String(k.capital_cents/100),setPriceValue)}
      </>:rmBox('Take back',editing?correctedValue:String(k.fixed_cents/100),setCorrectedValue)}
     </div>
     {box??<div className="flex flex-wrap gap-2">{actions}</div>}
    </div>;
   })():<>
   <div className="grid gap-2 grid-cols-2 sm:grid-cols-3">
    {cell('Dealer',<span className="block truncate">{k.dealer.name}</span>,`${k.dealer.bankName} ···${k.dealer.accountNumber?.slice(-4)}`)}
    {!(embedded&&director&&!k.approved_at)&&cell('Deal',k.terms==='profit_split'?`${(k.dealer_basis_points??0)/100}% profit share`:`Take back ${formatCents(k.fixed_cents)}`)}
    {cell('Status',k.approved_at?<span className="cs-chip cs-chip-green">Approved</span>:<span className="cs-chip cs-chip-gold">Not approved</span>)}
   </div>
   {review&&<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
    {cell('Car costs',formatCents(review.costCents))}
    {cell('Our profit',formatCents(review.companyResultCents))}
    {(review.dealerHeldCents??0)>0&&cell('Got from the loan',formatCents(review.dealerHeldCents))}
    {cell('Dealer gets',<span className="font-semibold text-[#F6DA84]">{formatCents(review.dealerPayableCents)}</span>)}
    {review.dealerOwesCompanyCents>0&&cell('Dealer owes us',formatCents(review.dealerOwesCompanyCents))}
   </div>}

   </>}
   {data?.reviewIssue&&<p className="text-sm text-[#F3C969]">{consignmentReviewMessage(data.reviewIssue)}</p>}
   {director&&!k.approved_at&&!redo&&data?.review&&<div className="cs-row cs-warn flex flex-wrap items-center gap-x-5 gap-y-2.5">
    <label className="flex items-center gap-2 text-sm text-white min-h-[36px]"><input type="checkbox" className="w-4 h-4 accent-[#EAB820]" checked={costsConfirmed} onChange={e=>setCostsConfirmed(e.target.checked)}/>Bills checked</label>
    {noAgreement&&<label className="flex items-center gap-2 text-sm text-white min-h-[36px]"><input type="checkbox" className="w-4 h-4 accent-[#EAB820]" checked={agreementLater} onChange={e=>setAgreementLater(e.target.checked)}/>Agreement comes later</label>}
    <button type="button" className="cs-btn-gold sm:ml-auto" disabled={!costsConfirmed||busy||noAgreement&&!agreementLater} onClick={()=>setConfirm('approve')}>Approve {formatCents(data.review.dealerPayableCents)}</button>
   </div>}

   <div className="cs-row flex flex-wrap items-center gap-2">
    <span className="text-sm text-white mr-auto">Agreement</span>
    {(data?.documents??[]).map(doc=><button key={doc.id} type="button" className={`${small} max-w-[220px]`} title={doc.name} onClick={async()=>{try{const r=await consignmentRequest<{url:string}>('open_document',{documentId:doc.id});if(useStore.getState().currentUser?.id===actorId)setAgreementLink(r.url);}catch(e){setError(e instanceof Error?e.message:'Could not open the agreement.');}}}><span className="truncate">{doc.name}{doc.currentTerms===false?' (old)':''}</span></button>)}
    {agreementLink&&<a href={agreementLink} target="_blank" rel="noopener noreferrer" className="text-sm text-[#F2CF5B] underline">View</a>}
    {(data?.documents??[]).length===0&&<span className="cs-chip cs-chip-gold">{data?.agreementToFollow?'To follow':'Missing'}</span>}
    {data?.agreementReviewRequired&&(data.corrections?.length??0)>0&&<span className="cs-chip cs-chip-gold">New one needed</span>}
    {canUpload&&(!k.approved_at||!!data?.agreementToFollow)&&<label className={`${small} cursor-pointer focus-within:ring-2 focus-within:ring-[#F7D96A] ${uploading?'opacity-50 pointer-events-none':''}`}><input type="file" accept="image/png,image/jpeg,application/pdf" className="sr-only" disabled={uploading} onChange={e=>{const f=e.target.files?.[0];e.target.value='';if(f)void upload(f);}}/>{uploading?'Uploading…':'Upload agreement'}</label>}
   </div>

   {(embedded?rows.filter(p=>p.type==='consignment_payout'):rows).length>0&&<div className="space-y-2">
    {!embedded&&<p className="text-sm font-semibold text-white pt-1">Money & bills</p>}
    {(embedded?rows.filter(p=>p.type==='consignment_payout'):rows).map(p=>{
     const inbound=INBOUND.includes(p.type),left=paymentBalanceCents(p),amountCents=Math.round(p.amount*100);
     const canPay=director&&!p.obligationReplaced&&p.status==='pending'&&left>0&&(inbound||!!k.approved_at||p.id===k.lender_payment_id||p.type==='customer_refund');
     const canFix=canFixBill(p);
     return <div key={p.id} className="cs-row flex flex-wrap items-center gap-x-3 gap-y-2">
      <div className="min-w-0 flex-1 basis-40"><p className="text-sm text-white truncate">{PAY_LABEL[p.type]??p.type.split('_').join(' ')}</p><p className="text-xs text-gray-400 truncate">{p.recipientName}</p></div>
      <span className="cs-num text-sm font-semibold text-white">{formatCents(amountCents)}</span>
      {p.obligationReplaced?<span className="cs-chip cs-chip-grey">Old deal</span>
       :p.status==='transferred'||left===0?<span className="cs-chip cs-chip-green">{inbound?'Received':'Paid'}</span>
       :<span className="cs-chip cs-chip-gold">{left<amountCents?`${formatCents(left)} left`:inbound?'Waiting':'Unpaid'}</span>}
      <span className="flex gap-1.5 ml-auto">
       {canPay&&<button type="button" className="cs-btn-gold !min-h-[34px] !px-3 !text-[13px]" onClick={()=>inbound?setReceipt(p):setPayment(p)}>{inbound?'Mark received':'Pay'}</button>}
       {canFix&&<button type="button" className={small} onClick={()=>openBillFix(p)}>{k.approved_at?'Adjust bill':'Correct bill'}</button>}
       <button type="button" className={small} aria-label="Invoices and receipts" title="Invoices and receipts" onClick={()=>setDocumentPayment(p.id)}><Paperclip size={15}/></button>
      </span>
     </div>;})}
   </div>}

   {paperRow(lockedDeal)}
   {director&&<div className="flex flex-wrap gap-x-5">
    {!k.approved_at&&!embedded&&<button type="button" className={linkBtn} onClick={()=>{setCorrecting(!correcting);setCorrectedValue(String(k.terms==='profit_split'?(k.dealer_basis_points??0)/100:k.fixed_cents/100));}}>{correcting?'Close':'Correct terms'}</button>}
    {!!k.approved_at&&dealerUnpaid&&<button type="button" className="cs-btn" disabled={busy} onClick={()=>setConfirm('undo_approve')}>Undo deal</button>}
    {!!k.approved_at&&!dealerUnpaid&&<button type="button" className={linkBtn} onClick={()=>setAmending(!amending)}>{amending?'Close':'Change amount'}</button>}
   </div>}
   {director&&!k.approved_at&&correcting&&<div className="cs-row space-y-2">
    <label className="block"><span className="cs-label">{k.terms==='profit_split'?'Dealer share (%)':'Take back (RM)'}</span><input className="input block w-full sm:w-52 rounded-xl px-3 py-2 mt-1 text-sm" type="number" min="0" step="0.01" value={correctedValue} onChange={e=>setCorrectedValue(e.target.value)}/></label>
    <label className="block"><span className="cs-label">Reason</span><textarea className="input block w-full rounded-xl px-3 py-2 mt-1 text-sm" maxLength={1000} value={correctionReason} onChange={e=>setCorrectionReason(e.target.value)}/></label>
    <button type="button" className="cs-btn" disabled={busy||correctionReason.trim().length<5||!data?.termsRevision||!correctionValid} onClick={()=>setConfirm('correct_terms')}>Next</button>
   </div>}
   {director&&!!k.approved_at&&amending&&data&&<ConsignmentSettlementAdjustment data={data} actorId={actorId} onDocumentsChanged={()=>void query.reload()} busy={busy} onSave={async body=>{const saved=await act.run<ConsignmentSnapshot>(slotPrefix+'adjust_settlement','adjust_settlement',{scope:'consignment_finance',...body},'Amend approved settlement');await apply(saved);if(saved)setAmending(false);return !!saved;}}/>}
  </>}

  {!embedded&&history.length>0&&<details className="cs-row">
   <summary className="text-sm text-gray-300 cursor-pointer min-h-[28px]">History ({history.length})</summary>
   <div className="space-y-3 mt-2">{history}</div>
  </details>}
  {(!embedded||!!query.error)&&<button type="button" className="text-xs text-gray-400 hover:text-white min-h-[32px]" onClick={()=>void query.reload()}>{query.error?'Try again':'Refresh'}</button>}

  {billForm&&<Modal isOpen onClose={()=>setBillForm(null)} title={k?.approved_at?"Adjust approved bill":"Correct unpaid bill"} maxWidth="max-w-lg"><div className="space-y-3"><p className="text-sm text-gray-300">{billForm.payment.recipientName} · Current amount {formatCents(billForm.payment.amount*100)}</p><label className="block text-sm text-gray-300">Correct amount (RM)<input type="number" min="0.01" step="0.01" className="input block w-full p-2" value={billForm.amount} onChange={e=>{setBillPreview(null);setBillForm({...billForm,amount:e.target.value});}}/></label><label className="block text-sm text-gray-300">Supporting invoice<select className="input block w-full p-2" value={billForm.invoice} onChange={e=>{setBillPreview(null);setBillForm({...billForm,invoice:e.target.value});}}><option value="">Choose uploaded invoice</option>{billInvoices.map(d=><option key={d.documentId} value={d.documentId}>{d.name}</option>)}</select></label><p className="text-xs text-gray-400">{k?.approved_at?'For an approved bill, upload the corrected invoice or supplier credit note under Invoices & receipts first.':'If missing, close this window and upload the invoice under Invoices & receipts.'}</p><label className="block text-sm text-gray-300">Reason for bill correction<textarea className="input block w-full p-2" maxLength={1000} value={billForm.reason} onChange={e=>{setBillPreview(null);setBillForm({...billForm,reason:e.target.value});}}/></label>{act.error&&<p role="alert" className="text-red-400 text-sm">{act.error.message}</p>}<button type="button" className="btn-gold rounded-lg p-2 text-sm" disabled={billReviewBusy||busy||!data?.billRevision||!billForm.invoice||billForm.reason.trim().length<5||parseRinggit(billForm.amount)===null||parseRinggit(billForm.amount)===(k?.approved_at?billFamily?.totalCents:Math.round(billForm.payment.amount*100))} onClick={()=>void reviewBill()}>{billReviewBusy?'Checking…':k?.approved_at?'Review bill adjustment':'Review bill correction'}</button>{error&&<p role="alert" className="text-red-400 text-sm">{error}</p>}{billPreview&&<div className="text-sm text-gray-300 space-y-1"><p>Supplier still to pay: {formatCents(billPreview.supplier?.payableCents)}</p><p>Supplier owes back: {formatCents(billPreview.supplier?.receivableCents)}</p><p>Revised car costs: {formatCents(billPreview.after.costCents)}</p><p>Revised company profit / loss: {formatCents(billPreview.after.companyResultCents)}</p><button type="button" className="btn-gold rounded-lg px-3 py-2" disabled={!!act.busy} onClick={()=>setConfirm('correct_bill')}>Confirm bill adjustment</button></div>}</div></Modal>}
  {documentPayment&&<CompanyPaymentDocuments paymentId={documentPayment} onClose={()=>{setDocumentPayment('');void query.reload();}}/>}
  {receipt&&<CompanyBankReceiptDialog key={actorId+':'+receipt.id} payment={receipt} actorId={actorId} onClose={()=>{setReceipt(null);void query.reload();}}/>}
  {payment&&<CompanyBankPaymentDialog key={actorId+':'+payment.id} payments={[payment]} actorId={actorId} onClose={()=>{setPayment(null);void query.reload();}}/>}
  <ConfirmSheet isOpen={confirm!==null} onClose={()=>setConfirm(null)} title={confirm==='undo_approve'?'Undo this deal?':confirm==='correct_bill'?(k?.approved_at?'Adjust this approved bill?':'Correct this unpaid bill?'):confirm==='correct_terms'?'Correct these dealer terms?':confirm==='open'?'Open this dealer deal?':'Approve the dealer amount?'} variant="warning" message={confirm==='undo_approve'?'Approve is removed: its books entry and the unpaid dealer payout go. Change the deal, then approve again.':confirm==='correct_bill'?(k?.approved_at?'The original bill and bank payments stay in history. This records the revised car cost, supplier balance and profit shares. A refund only changes bank money when separately recorded with proof.':'The old bill values, selected invoice and your reason stay in the history. Only the unpaid bill and matching car cost change. No bank money moves.'):confirm==='correct_terms'?'The old terms and your reason will stay in the history. Upload a new dealer agreement before approval. This does not move bank money.':confirm==='open'&&!preview&&choice?`${choice.terms==='profit_split'?`Profit sharing · dealer ${choice.splitPercent}%`:`Take back · ${formatCents(Math.round((choice.fixedAmount??0)*100))}`}. The deal is saved on the car and recorded. No bank money moves.`:confirm==='open'?(preview?.tradeInCents?'The agreed customer invoice, trade-in credit, dealer terms and lender balance will be recorded. No bank money moves at this step.':'The agreed customer invoice, dealer terms and lender balance will be recorded. No bank money moves at this step.'):'This saves the checked car costs and agreed dealer balance. Future changes need a reviewed correction. No bank money moves at this step.'} confirmLabel={confirm==='undo_approve'?'Undo deal':confirm==='correct_bill'?(k?.approved_at?'Save bill adjustment':'Save bill correction'):confirm==='correct_terms'?'Save correction':confirm==='open'?'Open deal':'Approve settlement'} onConfirm={()=>{const action=confirm;setConfirm(null);if(action)void mutate(action);}}/>
 </section>;
}

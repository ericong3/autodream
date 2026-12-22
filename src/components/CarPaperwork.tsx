// Car page › Paperwork (step 5): this car's missing papers, each with its own upload button.
// Same uploads as the to-do list (invoice / slip for bills, slip for money in, dealer agreement, green card).
import { useState } from 'react';
import { Link } from 'react-router-dom';
import type { Car } from '../types';
import { formatCents, prepareProof } from '../lib/investorFinance';
import { uploadCompanyEvidence } from '../lib/companyEvidence';
import { uploadMoneySlip } from '../lib/moneyReceived';
import { consignmentRequest } from '../lib/consignmentFinance';
import type { DocTodoList } from '../lib/docTodo';
import { investorRequest, type CarBill } from '../lib/investorFinance';
import './carMoney.css';

type Need = { label: string; upload?: (f: File) => Promise<unknown>; open?: () => void };
type Row = { key: string; group: 'Loan' | 'Investor bills' | 'Bills' | 'Money received' | 'Car papers' | 'Sent back'; title: string; sub: string; red?: boolean; needs: Need[] };
const day = (iso: string | null) => iso ? new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : '';
const word = (t: string) => t.split('_').join(' ');

export function carPaperRows(car: Car, data: DocTodoList | undefined, openCard: () => void, investorBills: CarBill[] = []): Row[] {
  const rows: Row[] = [];
  for (const b of investorBills) rows.push({ key: 'ib:' + b.id, group: 'Investor bills', title: b.payee ? `${b.purpose} · ${b.payee}` : b.purpose, sub: [formatCents(b.amountCents), day(b.createdAt), b.state === 'pending' ? 'waiting for Director' : 'approved'].join(' · '),
    needs: [{ label: 'Invoice', upload: async (f: File) => investorRequest('proof_upload', { billId: b.id, kind: 'bill', ...(await prepareProof(f)) }) }] });
  if (!data) return rows;
  const waiting = new Set(data.open.map((r) => r.paymentId || r.moneyId || ('car:' + r.carId)));
  for (const d of data.items) if (d.carId === car.id && !waiting.has(d.paymentId)) rows.push({ key: 'p:' + d.paymentId, group: d.type === 'loan_disbursement' ? 'Loan' : 'Bills',
    title: d.recipientName ? `${word(d.type)} · ${d.recipientName}` : word(d.type), sub: [d.amountCents !== null ? formatCents(d.amountCents) : '', day(d.date), d.status === 'transferred' ? 'paid' : 'not paid yet'].filter(Boolean).join(' · '),
    needs: [...(d.needInvoice ? [{ label: d.type === 'loan_disbursement' ? 'Disbursement summary' : 'Invoice', upload: (f: File) => uploadCompanyEvidence(d.paymentId, 'invoice', f) }] : []), ...(d.needReceipt ? [{ label: 'Slip', upload: (f: File) => uploadCompanyEvidence(d.paymentId, 'payment', f) }] : [])] });
  for (const m of data.moneyWithoutSlip) if (m.carId === car.id && !waiting.has(m.id)) rows.push({ key: 'm:' + m.id, group: 'Money received',
    title: /^tally\b/i.test(m.note?.trim() ?? '') || !m.note?.trim() ? 'Money received' : m.note.trim(), sub: [formatCents(m.amountCents), day(m.receivedOn), m.bankName].filter(Boolean).join(' · '),
    needs: [{ label: 'Slip', upload: (f: File) => uploadMoneySlip(m.id, f) }] });
  if (!car.greenCard) rows.push({ key: 'gc', group: 'Car papers', title: 'Green card', sub: 'missing', red: true, needs: [{ label: 'Photo', open: openCard }] });
  for (const a of data.agreements) if (a.carId === car.id && !waiting.has('car:' + a.carId)) rows.push({ key: 'a:' + a.carId, group: 'Car papers',
    title: `Dealer agreement${a.dealer ? ' · ' + a.dealer : ''}`, sub: 'not uploaded', needs: [{ label: 'Agreement', upload: async (f: File) => consignmentRequest('upload', { carId: a.carId, ...(await prepareProof(f)) }) }] });
  for (const r of data.open) if (r.carId === car.id) rows.push({ key: 'r:' + r.id, group: 'Sent back', title: r.label, sub: `“${r.reason}” · waiting for the Director`, needs: [] });
  return rows;
}

export default function CarPaperwork({ car, data, loading, onChanged, openCard, todoLink, more, investorBills = [], onInvestorChanged }: {
  car: Car; investorBills?: CarBill[]; onInvestorChanged?: () => void; data: DocTodoList | undefined; loading: boolean; onChanged: () => void; openCard: () => void; todoLink: string | null; more: boolean;
}) {
  const [busy, setBusy] = useState(''), [error, setError] = useState('');
  if (loading && !data) return <p className="text-sm text-gray-400">Loading papers…</p>;
  const rows = carPaperRows(car, data, openCard, investorBills);
  const upload = async (key: string, n: Need, f?: File) => {
    if (!f || !n.upload) return;
    setBusy(key + n.label); setError('');
    try { await n.upload(f); onChanged(); if (key.startsWith('ib:')) onInvestorChanged?.(); } catch (e) { setError(e instanceof Error ? e.message : 'Upload failed. Try again.'); } finally { setBusy(''); }
  };
  const ORDER = ['Loan', 'Investor bills', 'Bills', 'Money received', 'Car papers', 'Sent back'] as const;
  const first = ORDER.flatMap((g) => rows.filter((r) => r.group === g)).find((r) => r.needs.length);
  return <div className="cm space-y-1">
    {rows.length === 0 && <p className="cm-allok"><i className="cm-dot g" /> All papers in</p>}
    {ORDER.map((g) => {
      const xs = rows.filter((r) => r.group === g); if (!xs.length) return null;
      return <div key={g}>
        <p className="cm-pgrp">{g === 'Loan' ? 'Bank loan · disbursement summary' : g === 'Investor bills' ? 'Investor bills · invoice' : g === 'Bills' ? 'Bills · invoice or slip' : g === 'Money received' ? 'Money received · slip' : g}</p>
        {xs.map((r) => <div key={r.key} className="cm-prow">
          <i className={`cm-dot ${r.red ? 'r' : 'o'}`} />
          <span className="cm-pt">{r.title}<small>{r.sub}</small></span>
          <span className="cm-pbtns">{r.needs.map((n, i) => {
            const main = r === first && i === 0, label = busy === r.key + n.label ? 'Uploading…' : `↑ ${n.label}`;
            return n.open ? <button key={n.label} type="button" className={`cm-up${main ? ' main' : ''}`} onClick={n.open}>{label}</button>
              : <label key={n.label} className={`cm-up${main ? ' main' : ''}${busy ? ' off' : ''}`}>{label}
                <input type="file" className="hidden" accept="image/png,image/jpeg,application/pdf" aria-label={`Upload ${n.label} · ${r.title}`} onChange={(e) => { void upload(r.key, n, e.target.files?.[0]); e.target.value = ''; }} /></label>;
          })}</span>
        </div>)}
      </div>;
    })}
    {error && <p className="text-sm text-red-300" role="alert">{error}</p>}
    {more && todoLink && <Link to={todoLink} className="cm-more">More on the to-do list ›</Link>}
  </div>;
}

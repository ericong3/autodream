// Bank statement page (Director): every bank line, what the app says it is, what it is linked to,
// and the trail. Pure rules, no I/O, so it can be tested alone. Money in cents.
//   ok      = answered in Tally and everything it points to is there (bill paid)
//   open    = not answered yet, "not sure yet", money held to give back, or a bill not marked paid
//   problem = answered, but what it points to is gone or changed (would not tally)
import type { OutAnswer } from './tallyOut';
import type { InAnswer } from './tallyIn';
import { IN_LABEL } from './tallyIn';
import type { TallyMark } from './tally';

export type Line = { id: string; date: string; cents: number; text: string; who?: string };
export type PayLite = { id: string; type: string; status: string; amount: number; carId?: string; recipientName?: string; description?: string };
export type CarLite = { id: string; plate: string; name: string; purchaseCents: number; costIds: string[] };
export type ClaimLite = { id: string; carId: string; carPlate: string | null };
export type RowState = 'ok' | 'open' | 'problem';
export type Step = { k: string; text: string; state: RowState; carId?: string };
export type Row = { id: string; date: string; cents: number; text: string; says: string; linked: string; state: RowState; why?: string; trail: Step[] };

const WORD: Record<string, string> = {
  repair: 'Repair', misc_cost: 'Car cost', expense_claim: 'Staff claim', salesman_commission: 'Commission', source_commission: 'Commission',
  intake_bonus: 'Intake bonus', purchase_settlement: 'Loan settlement', customer_refund: 'Refund to customer', consignment_payout: 'Dealer payout',
  salary: 'Pay', allowance: 'Allowance', director_fee: 'Director pay', investor_payout: 'Investor payout',
};
const rm = (c: number) => 'RM ' + (c / 100).toLocaleString('en-MY', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function statementRows(o: {
  lines: Line[]; outs: OutAnswer[]; ins: InAnswer[]; marks: TallyMark[]; claims: ClaimLite[];
  payments: PayLite[]; cars: CarLite[]; heldTies?: { inId: string; cents: number }[];
}): Row[] {
  const pay = new Map(o.payments.map((p) => [p.id, p]));
  const car = new Map(o.cars.map((c) => [c.id, c]));
  const costCar = new Map<string, CarLite>();
  for (const c of o.cars) for (const id of c.costIds) costCar.set(id, c);
  const outBy = new Map(o.outs.map((a) => [a.lineId, a]));
  const inBy = new Map(o.ins.map((a) => [a.lineId, a]));
  const claim = new Map(o.claims.map((c) => [c.id, c]));
  const receipt = new Map<string, string[]>();   // line → car plates of the receipts on it
  for (const m of o.marks) if (m.kind === 'same') {
    const plate = claim.get(m.claimId)?.carPlate ?? '';
    for (const id of m.lines?.length ? m.lines.map((x) => x.lineId) : m.lineId ? [m.lineId] : []) receipt.set(id, [...(receipt.get(id) ?? []), plate]);
  }
  const used = new Map<string, number>();
  for (const a of o.outs) if (a.kind === 'car') for (const b of a.bills) used.set(b.id, (used.get(b.id) ?? 0) + b.cents);
  const given = new Map<string, number>();
  for (const t of o.heldTies ?? []) given.set(t.inId, (given.get(t.inId) ?? 0) + Number(t.cents));
  const plateOf = (id?: string | null) => (id && car.get(id)?.plate) || '';

  const lineBy = new Map(o.lines.map((l) => [l.id, l]));
  const outAns = new Map(o.outs.map((a) => [a.id, a]));
  const rowOf = (l: Line): Row => {
    const base = { id: l.id, date: l.date, cents: l.cents, text: [l.who, l.text].filter(Boolean).join(' · ') };
    const bank: Step = { k: 'Bank', text: `${l.date} · ${l.cents < 0 ? '−' : '+'}${rm(Math.abs(l.cents))}`, state: 'ok' };
    if (l.cents < 0) {
      const a = outBy.get(l.id);
      if (!a) return { ...base, says: 'Not answered', linked: '', state: 'open', trail: [bank, { k: 'Tally', text: 'Not answered', state: 'open' }] };
      if (a.kind === 'wait') return { ...base, says: 'Not sure yet', linked: a.why ?? '', state: 'open', trail: [bank, { k: 'Tally', text: `Not sure yet${a.why ? ' · ' + a.why : ''}`, state: 'open' }] };
      if (a.kind === 'general') return { ...base, says: a.group ?? 'General', linked: ['General', a.note].filter(Boolean).join(' · '), state: 'ok',
        trail: [bank, { k: 'General', text: [a.group, a.note].filter(Boolean).join(' · '), state: 'ok' }] };
      // Car: each bill, car price or cost it paid.
      const steps: Step[] = [], words: string[] = [], links: string[] = [];
      for (const b of a.bills) {
        let s: Step;
        if (b.id.startsWith('buy:')) {
          const c = car.get(b.id.slice(4));
          s = c ? { k: 'Car', text: `Buy car · ${c.plate} ${c.name}`, state: (used.get(b.id) ?? 0) > c.purchaseCents ? 'problem' : 'ok', carId: c.id } : { k: 'Car', text: 'Car is gone', state: 'problem' };
          words.push('Buy car'); if (c) links.push(c.plate);
        } else if (b.id.startsWith('cost:') || b.id.startsWith('rep:')) {
          const c = costCar.get(b.id);
          s = c ? { k: 'Cost', text: `${b.id.startsWith('rep:') ? 'Repair' : 'Car cost'} · ${c.plate} · ${rm(b.cents)}`, state: 'ok', carId: c.id } : { k: 'Cost', text: 'Cost removed from the car', state: 'problem' };
          words.push(b.id.startsWith('rep:') ? 'Repair' : 'Car cost'); if (c) links.push(c.plate);
        } else if (b.id.startsWith('refund:')) {
          const c = car.get(b.id.slice(7));
          s = { k: 'Refund', text: `Refund to customer · ${c?.plate ?? ''}`, state: 'ok', carId: c?.id };
          words.push('Refund to customer'); if (c) links.push(c.plate);
        } else {
          const p = pay.get(b.id);
          if (!p) { s = { k: 'Bill', text: 'Bill removed', state: 'problem' }; words.push('Bill'); }
          else {
            const over = (used.get(b.id) ?? 0) > Math.round(Math.abs(p.amount) * 100);
            const paid = p.status === 'transferred';
            const left = Math.round(Math.abs(p.amount) * 100) - (used.get(b.id) ?? 0);
            const word = (p.id.startsWith('intro-') ? 'Introducer comm.' : WORD[p.type]) ?? p.type;
            const plate = plateOf(p.carId);
            s = { k: 'Bill', text: `${word}${p.recipientName ? ' · ' + p.recipientName : ''}${plate ? ' · ' + plate : ''} · ${rm(b.cents)}${over ? ' · bill now ' + rm(Math.round(Math.abs(p.amount) * 100)) : paid ? ' · paid' : left > 0 && (used.get(b.id) ?? 0) > 0 ? ' · bill ' + rm(Math.round(Math.abs(p.amount) * 100)) + ' · ' + rm(left) + ' left' : ' · not marked paid'}`,
              state: over ? 'problem' : paid ? 'ok' : 'open', carId: p.carId };
            words.push(word); links.push(plate || p.recipientName || '');
          }
        }
        steps.push(s);
      }
      for (const d of a.adds) { const c = car.get(d.carId); steps.push({ k: 'Cost', text: `New cost · ${d.what} · ${c?.plate ?? ''} · ${rm(d.cents)}`, state: c ? 'ok' : 'problem', carId: d.carId }); words.push(d.what); if (c) links.push(c.plate); }
      if (a.overCents > 0) steps.push({ k: 'Extra', text: `${rm(a.overCents)} ${a.overKind === 'customer' ? 'top up from the customer' : a.overKind === 'general' ? `General · ${a.group ?? ''}${a.note ? ' · ' + a.note : ''}` : 'to get back'}`, state: 'ok' });
      const state: RowState = steps.some((s) => s.state === 'problem') ? 'problem' : steps.some((s) => s.state === 'open') ? 'open' : 'ok';
      const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))];
      const w = uniq(words), ln = uniq(links);
      return { ...base, says: w[0] ? w[0] + (w.length > 1 ? ` +${w.length - 1}` : '') : 'Car', linked: ln.slice(0, 2).join(', ') + (ln.length > 2 ? ` +${ln.length - 2}` : ''),
        state, why: state === 'problem' ? steps.find((s) => s.state === 'problem')?.text : state === 'open' ? steps.find((s) => s.state === 'open')?.text : undefined, trail: [bank, ...steps] };
    }
    // Money in
    const plates = receipt.get(l.id);
    if (plates) return { ...base, says: 'Customer receipt', linked: [...new Set(plates.filter(Boolean))].join(', '), state: 'ok',
      trail: [bank, ...plates.map((p) => ({ k: 'Receipt', text: `Salesman receipt · ${p}`, state: 'ok' as RowState }))] };
    const a = inBy.get(l.id);
    if (!a) return { ...base, says: 'Not answered', linked: '', state: 'open', trail: [bank, { k: 'Tally', text: 'Not answered', state: 'open' }] };
    if (a.kind === 'wait') return { ...base, says: 'Not sure yet', linked: a.why ?? '', state: 'open', trail: [bank, { k: 'Tally', text: `Not sure yet${a.why ? ' · ' + a.why : ''}`, state: 'open' }] };
    const plate = plateOf(a.carId);
    const steps: Step[] = [{ k: plate ? 'Car' : 'Money in', text: [IN_LABEL[a.kind], plate, a.note].filter(Boolean).join(' · '), state: 'ok', carId: a.carId ?? undefined }];
    let state: RowState = 'ok', why: string | undefined;
    if (a.kind === 'held') {
      const left = a.cents - (given.get(a.id) ?? 0);
      steps.push(left > 0 ? { k: 'Give back', text: `${rm(left)} still to give back`, state: 'open' } : { k: 'Give back', text: 'Given back ✓ · owes 0', state: 'ok' });
      if (left > 0) { state = 'open'; why = `${rm(left)} still to give back`; }
    }
    // Top up / refund / deposit back: tied to a money-out line (the customer's money we paid on, a to-get-back, a deposit).
    let tied = '';
    if (a.tieId) {
      const ta = outAns.get(a.tieId), tl = ta && lineBy.get(ta.lineId);
      if (tl) {
        const tr = rowOf(tl);
        tied = tr.linked || tr.says;
        steps.push({ k: 'Paid out', text: `${tl.date} · −${rm(Math.abs(tl.cents))} · ${[tr.says, tr.linked].filter(Boolean).join(' · ')}`, state: 'ok', carId: tr.trail.find((s) => s.carId)?.carId });
      } else { steps.push({ k: 'Paid out', text: 'Money-out line not found', state: 'problem' }); state = 'problem'; why = 'Money-out line not found'; }
    }
    return { ...base, says: IN_LABEL[a.kind], linked: [plate || tied, a.note].filter(Boolean).join(' · '), state, why, trail: [bank, ...steps] };
  };
  return o.lines.map(rowOf);
}

export const statementMonths = (rows: Row[]) => [...new Set(rows.map((r) => r.date.slice(0, 7)))].sort();

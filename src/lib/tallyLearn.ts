// Tally money out: the app's "notebook". It learns from the answers already saved (no table of its own):
// the same name on a bank line → the same General group (step 1), or the same person's payslip
// for the same month gap (step 2). Only a suggestion: the Director still says yes.
// Newest answers win: the last 3 answers for a name must mostly agree, so a wrong habit fixes itself.
import type { OutAnswer, OutLine } from './tallyOut';

// Words every bank line has, or that say nothing about who was paid.
const NOISE = new Set(['DUITNOW', 'TRSF', 'TRF', 'TRANSFER', 'DR', 'CR', 'IBG', 'IBFT', 'GIRO', 'JOMPAY', 'FPX', 'INSTANT', 'PAYMENT', 'PYMT', 'PMT', 'TO', 'FROM', 'FUND', 'FUNDS', 'ACCOUNT', 'ACC', 'ONLINE', 'MBB', 'M2U', 'CIMB', 'PBB', 'PBE', 'RHB', 'HLB', 'BANK', 'REF', 'INV', 'INVOICE', 'IV',
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'SEPT', 'OCT', 'NOV', 'DEC', 'SDN', 'BHD', 'BERHAD', 'PLT', 'ENTERPRISE', 'ENTERPRISES', 'THE', 'AND']);
const words = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, ' ').trim().split(' ').filter((w) => w && !NOISE.has(w) && !/\d/.test(w) && w.length >= 2);

/** The name of who was paid, as the notebook writes it: the payee on the line, else its first words. */
export function nameKey(line: Pick<OutLine, 'text' | 'who'>): string | null {
  const w = line.who ? words(line.who) : [];
  if (w.length) return w.slice(0, 3).join(' ');
  const t = words(line.text);
  return t.length ? t.slice(0, 2).join(' ') : null;
}

// Groups that are one-off or tied to another line: never learned.
const NOT_LEARNED = new Set(['Other', 'Deposit given back', 'Customer refund', 'Deposit', 'Car deposit']);
const monthNo = (m: string) => Number(m.slice(0, 4)) * 12 + Number(m.slice(5, 7)) - 1;

export type Learned =
  | { kind: 'general'; key: string; group: string; times: number }
  | { kind: 'pay'; key: string; userId: string; gap: number; times: number };
/** A payslip line (pay item) → whose payslip and which month. */
export type SlipOf = Map<string, { userId: string; month: string }>;

/** The newest answers (up to 3) for each name, each turned into what it teaches. */
function lessons(answers: OutAnswer[], lineById: Map<string, OutLine>, slipOf: SlipOf) {
  const by = new Map<string, { date: string; what: string; l: Learned }[]>();
  for (const a of answers) {
    const line = lineById.get(a.lineId);
    if (!line) continue;
    const key = nameKey(line);
    if (!key) continue;
    let l: Learned | null = null;
    if (a.kind === 'general' && a.group && !NOT_LEARNED.has(a.group)) l = { kind: 'general', key, group: a.group, times: 0 };
    else if (a.kind === 'car' && a.bills.length && line.who) {
      const s = a.bills.map((b) => slipOf.get(b.id));
      // Every bill on a payslip of the same person and month.
      if (s.every((x) => x && x.userId === s[0]!.userId && x.month === s[0]!.month)) l = { kind: 'pay', key, userId: s[0]!.userId, gap: monthNo(line.date.slice(0, 7)) - monthNo(s[0]!.month), times: 0 };
    }
    // Any other answer for this name still counts (it can break a habit).
    const what = l ? (l.kind === 'general' ? 'g:' + l.group : `p:${l.userId}:${l.gap}`) : 'x:' + a.kind;
    by.set(key, [...(by.get(key) ?? []), { date: line.date, what, l: l ?? { kind: 'general', key, group: '', times: 0 } }]);
  }
  return by;
}

/** What the notebook says for each name: the answer most of the last 3 agree on. */
export function notebook(answers: OutAnswer[], lineById: Map<string, OutLine>, slipOf: SlipOf): Map<string, Learned> {
  const out = new Map<string, Learned>();
  for (const [key, xs] of lessons(answers, lineById, slipOf)) {
    const recent = [...xs].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 3);
    const count = new Map<string, number>();
    for (const r of recent) count.set(r.what, (count.get(r.what) ?? 0) + 1);
    const [top, n] = [...count].sort((a, b) => b[1] - a[1])[0];
    if (top.startsWith('x:') || n * 2 <= recent.length) continue;
    const pick = recent.find((r) => r.what === top)!.l;
    if (pick.kind === 'general' && !pick.group) continue;
    out.set(key, { ...pick, times: xs.filter((x) => x.what === top).length });
  }
  return out;
}

/** The month of the payslip a learned pay rule points to, for this bank line ("2026-06"). */
export function learnedMonth(bankDate: string, gap: number): string {
  const n = monthNo(bankDate.slice(0, 7)) - gap;
  return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, '0')}`;
}

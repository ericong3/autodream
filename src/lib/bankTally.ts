// Bank tally: each money-in line on the bank statement, next to the money recorded in the
// app (the salesmen's confirmed slips). Pure rules, no I/O, so they can be tested alone.
// Money is in cents. The app only suggests; the Director presses Match.
import type { BankCheckLine } from './bankCheckMatch';

export type TallySlip = { id: string; piece: string; method: string; amountCents: number; paidOn: string; note: string; slipName: string; submittedBy: string | null };
/** Money recorded in the app (one bank movement + books entry 'money-received:<id>'). */
export type BankMoney = {
  moneyId: string; journalId: string; carId: string; amountCents: number; receivedOn: string; bankId: string;
  plate: string | null; carName: string; slips: TallySlip[];
};

export type LineGroup = 'customer' | 'loan' | 'other';
export type LineHow = 'cash' | 'card' | 'transfer';

// Banks, dealers and finance companies that pay us loan money or buy cars.
const LOAN = /L\.?\s?M\.? MOTOR|BINGO CAR|AMBP\d|AEON CREDIT|TOYOTA CAPITAL|HONG LEONG|MAYBANK|AMBANK|RHB|CIMB|BANK ISLAM|BANK RAKYAT|AFFIN|ALLIANCE/i;
const OTHER = /BORNEO MOBILITY|CARSOME|DIRECT PURCHASE|INTEREST|DIVIDEND|REFUND|REVERSAL/i;

export const lineHow = (text: string): LineHow =>
  /DEP-CASH|CASH DEP/i.test(text) ? 'cash' : /DEP-MERCHANT|CARD PAYMNT|VISA|MASTERCARD|MYDEBIT|UNIONPAY/i.test(text) ? 'card' : 'transfer';

/** Which list a money-in line belongs to, from the words the bank printed. */
export function lineGroup(text: string): LineGroup {
  if (lineHow(text) !== 'transfer') return 'customer';
  if (LOAN.test(text)) return 'loan';
  if (OTHER.test(text)) return 'other';
  return 'customer';
}

/** The person or reference on the line, shortened for the screen. */
export function lineTitle(text: string): string {
  const how = lineHow(text);
  if (how === 'cash') return 'Cash deposit';
  if (how === 'card') return /MASTERCARD/i.test(text) ? 'Mastercard' : /VISA/i.test(text) ? 'Visa card' : 'Card terminal';
  // After "NO:<digits>" comes the sender's name in capitals, then their own words.
  // DuitNow QR: "...QR REF NO:123 AUTODREAM<NAME>" or "<NAME> AUTODREAMQR REF NO:123".
  const qr = /AUTODREAM([A-Z][A-Z .@'&/-]{3,})$/.exec(text)?.[1];
  if (qr && !/^QR\b/.test(qr)) return qr.trim().slice(0, 40);
  // Older statements: "DUITNOW TRSF CR 111919 NAME THEIR WORDS 2026...REF" (no "NO:"), all in capitals.
  const old = /^(?:DUITNOW (?:TRSF|QR(?: RPP)?) CR|TSFR FUND CR-ATM\/EFT|DEP-ECP)\s+\d+\s+(?:\d+X{3,}\d*\s+)?(.*)$/.exec(text)?.[1];
  if (old && !/NO:/.test(text)) {
    const words: string[] = [];
    for (const w of old.replace(/\s*AUTODREAM.*$/, '').split(/\s+/)) {
      if (!w || /^\d{6,}/.test(w) || (words.length >= 2 && /^(FUND|DEPOSIT|PAYMENT|PAY|BALANCE|BOOKING|CREDIT|TRANSFER|FINAL|DOWNPAYMENT|DP|REF)$/.test(w))) break;
      words.push(w);
    }
    if (words.length) return words.join(' ').slice(0, 40);
  }
  const after = (/NO:\s?\d+(?:X{4,}\d+)?\s?(.*)$/.exec(text)?.[1] ?? text).replace(/\s*AUTODREAM.*$/, '');
  const words: string[] = [];
  for (const w of after.split(/\s+/)) { if (!w || /[a-z]/.test(w)) break; words.push(w); }
  return (words.join(' ') || text).replace(/\s+/g, ' ').trim().slice(0, 40);
}

const dayN = (d: string) => Math.round(new Date(d + 'T00:00:00Z').getTime() / 86_400_000);
export const daysApart = (a: string, b: string) => dayN(a) - dayN(b);

/**
 * App money that could be this bank line: not more than the line, not yet on another line, received from
 * 7 days before to 3 days after (card money arrives later). Closest first.
 */
export function candidates(line: BankCheckLine, money: BankMoney[], taken: Set<string>): BankMoney[] {
  return money.filter((m) => !taken.has(m.journalId) && m.amountCents <= line.cents && daysApart(line.date, m.receivedOn) >= -3 && daysApart(line.date, m.receivedOn) <= 7)
    .sort((a, b) => Math.abs(daysApart(line.date, a.receivedOn)) - Math.abs(daysApart(line.date, b.receivedOn))
      || Number(b.amountCents === line.cents) - Number(a.amountCents === line.cents) || a.receivedOn.localeCompare(b.receivedOn));
}

/** What the app suggests: one exact amount (same day first), or same-day money that adds up (up to 4). */
export function suggest(line: BankCheckLine, near: BankMoney[]): string[] {
  const exact = near.filter((m) => m.amountCents === line.cents);
  const sameDay = exact.find((m) => m.receivedOn === line.date) ?? exact[0];
  if (sameDay) return [sameDay.journalId];
  const day = near.filter((m) => m.receivedOn === line.date && m.amountCents < line.cents).slice(0, 12);
  const pick = (from: number, left: number, chosen: BankMoney[]): BankMoney[] | null => {
    if (left === 0) return chosen;
    if (chosen.length === 4) return null;
    for (let i = from; i < day.length; i++) if (day[i].amountCents <= left) { const r = pick(i + 1, left - day[i].amountCents, [...chosen, day[i]]); if (r) return r; }
    return null;
  };
  return (pick(0, line.cents, []) ?? []).map((m) => m.journalId);
}

export type Fit = { state: 'exact' | 'bank_more' | 'app_more' | 'none'; diffCents: number };
/** Bank line against the ticked money. */
export function fit(line: BankCheckLine, picked: BankMoney[]): Fit {
  if (!picked.length) return { state: 'none', diffCents: line.cents };
  const diff = line.cents - picked.reduce((s, m) => s + m.amountCents, 0);
  return { state: diff === 0 ? 'exact' : diff > 0 ? 'bank_more' : 'app_more', diffCents: Math.abs(diff) };
}

/**
 * How each match was made: 'tally' = Matched here by the Director; 'auto' = the
 * same day and amount found by itself (Bank check counts it, Match here to confirm);
 * 'elsewhere' = done in Bank check (bills, garage money...).
 */
export type TallyState = 'tally' | 'auto' | 'elsewhere' | 'answered' | 'open';
export function tallyState(line: BankCheckLine, matchedIds: string[] | undefined): TallyState {
  if (line.details.done?.from === 'tally') return 'tally';
  if (line.details.done || line.status === 'matched') return 'elsewhere';
  if (matchedIds?.length) return matchedIds.every((id) => id.startsWith('money-received:')) ? 'auto' : 'elsewhere';
  if (line.details.answer) return 'answered';
  return 'open';
}

/** App money (from the bank's start, up to the last statement day) with no bank line. */
export function moneyWithoutLine(money: BankMoney[], taken: Set<string>, lastDay: string | undefined): BankMoney[] {
  if (!lastDay) return [];
  return money.filter((m) => !taken.has(m.journalId) && m.receivedOn <= lastDay);
}

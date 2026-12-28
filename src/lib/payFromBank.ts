// Pay a bill by picking its bank statement line (car page › Pay › From bank statement).
// Same as answering that line in Tally: the bill is paid on the bank date and the line is done.
// Pure rules, no I/O. Money in cents; a money-out line's cents are positive here.
import type { OutLine } from './tallyOut';

type RawLine = { id: string; date: string; cents: number; text: string; details?: { who?: unknown; memo?: unknown; ref?: unknown } };

/** Money-out lines not answered in Tally yet. */
export function freeOutLines(raw: RawLine[], answered: Set<string>): OutLine[] {
  const out: OutLine[] = [];
  for (const l of raw) {
    if (l.cents >= 0 || answered.has(l.id)) continue;
    const d = l.details ?? {};
    const text = [l.text, d.memo, d.ref].filter((x) => typeof x === 'string' && x.trim()).join(' ');
    out.push({ id: l.id, date: l.date, cents: -l.cents, text, who: typeof d.who === 'string' && d.who.trim() ? d.who.trim() : undefined });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/** The month to open on: the newest line with the same amount, else the newest month. */
export function startMonth(lines: OutLine[], cents: number): string {
  const same = lines.filter((l) => l.cents === cents);
  return (same[same.length - 1] ?? lines[lines.length - 1])?.date.slice(0, 7) ?? '';
}

/** Lines of one month: same amount first, then by date. */
export function monthLines(lines: OutLine[], month: string, cents: number): OutLine[] {
  return lines.filter((l) => l.date.startsWith(month)).sort((a, b) => Number(b.cents === cents) - Number(a.cents === cents) || a.date.localeCompare(b.date));
}

/**
 * What the bank line pays: every bill in full when the line is the same as all of them,
 * or part of one bill when the line is smaller. A line bigger than the bills: null (do it in Tally).
 */
export function billsFor(line: OutLine, bills: { id: string; cents: number }[]): { id: string; cents: number }[] | null {
  const total = bills.reduce((s, b) => s + b.cents, 0);
  if (!bills.length || line.cents <= 0) return null;
  if (line.cents === total) return bills.map((b) => ({ ...b }));
  if (bills.length === 1 && line.cents < total) return [{ id: bills[0].id, cents: line.cents }];
  return null;
}

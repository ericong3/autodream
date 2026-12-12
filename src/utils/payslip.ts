import { Payslip, User } from '../types';
import { getProrationFactor, isFullTimeIn } from './generatePayments';

// Approximate percentage-based Malaysian statutory calculations — EPF/SOCSO/EIS
// actually use banded lookup tables with specific cut-off amounts, not pure
// percentages, so these are a reasonable starting figure to review/adjust on
// the payslip form, not an authoritative number for government submission.
// Wage base = Basic Salary + Allowance only (excludes commission/bonus, which
// is the common treatment, though this varies by employer — adjust manually
// if yours differs).
export function calcEpfEmployee(wage: number): number {
  return Math.round(wage * 0.11 * 100) / 100;
}
export function calcEpfEmployer(wage: number): number {
  const rate = wage <= 5000 ? 0.13 : 0.12;
  return Math.round(wage * rate * 100) / 100;
}
export function calcSocsoEmployee(wage: number): number {
  return Math.round(Math.min(wage, 6000) * 0.005 * 100) / 100;
}
export function calcSocsoEmployer(wage: number): number {
  return Math.round(Math.min(wage, 6000) * 0.0175 * 100) / 100;
}
export function calcEisEmployee(wage: number): number {
  return Math.round(Math.min(wage, 6000) * 0.002 * 100) / 100;
}
export function calcEisEmployer(wage: number): number {
  return Math.round(Math.min(wage, 6000) * 0.002 * 100) / 100;
}

// PCB (Monthly Tax Deduction) — a rougher approximation than even the
// EPF/SOCSO/EIS estimates above: real PCB depends on marital status, number
// of children, zakat, and cumulative YTD income, none of which is tracked
// per staff member here. This assumes single/no-dependents and applies the
// resident individual progressive tax schedule to (annualized gross taxable
// pay − EPF relief − personal relief), then divides back to a monthly
// figure. Treat this purely as a starting number to review — PCB is the
// deduction most likely to need manual correction against an actual LHDN
// PCB calculation or payroll software output.
const RESIDENT_TAX_BRACKETS: { upTo: number; rate: number }[] = [
  { upTo: 5_000, rate: 0 },
  { upTo: 20_000, rate: 0.01 },
  { upTo: 35_000, rate: 0.03 },
  { upTo: 50_000, rate: 0.06 },
  { upTo: 70_000, rate: 0.11 },
  { upTo: 100_000, rate: 0.19 },
  { upTo: 400_000, rate: 0.25 },
  { upTo: 600_000, rate: 0.26 },
  { upTo: 2_000_000, rate: 0.28 },
  { upTo: Infinity, rate: 0.30 },
];

function annualTaxFromChargeableIncome(chargeable: number): number {
  let tax = 0;
  let lower = 0;
  for (const bracket of RESIDENT_TAX_BRACKETS) {
    if (chargeable <= lower) break;
    tax += (Math.min(chargeable, bracket.upTo) - lower) * bracket.rate;
    lower = bracket.upTo;
  }
  return tax;
}

// grossTaxable = basic + commission + bonus + allowance for the month (all
// cash pay is taxable, unlike EPF/SOCSO/EIS which commonly exclude commission).
export function calcPcbTax(grossTaxable: number, monthlyEpfEmployee: number): number {
  const annualGross = grossTaxable * 12;
  const annualEpfRelief = Math.min(monthlyEpfEmployee * 12, 4_000);
  const personalRelief = 9_000;
  const chargeable = Math.max(0, annualGross - annualEpfRelief - personalRelief);
  const annualTax = annualTaxFromChargeableIncome(chargeable);
  return Math.round((annualTax / 12) * 100) / 100;
}

// Mirrors the reference format: Employee ID "ADU-0007" + period "2026-05" ->
// Payslip No "ADU-2026-05-0007". Falls back to a plain concatenation if the
// employee ID isn't in the expected "PREFIX-0000" shape.
export function generatePayslipNo(employeeId: string, year: string, month: string): string {
  const parts = employeeId.split('-');
  if (parts.length === 2) return `${parts[0]}-${year}-${month}-${parts[1]}`;
  return `${employeeId}-${year}-${month}`;
}

// One payslip per person per month — "generating" is idempotent. If one
// already exists for this period, callers should show/reprint it rather
// than creating another; that's what actually caused the duplicate-row mess
// this replaced (repeated clicks each creating a brand new record).
export function findExistingPayslip(payslips: Payslip[], userId: string, month: string): Payslip | undefined {
  return payslips.find((p) => p.userId === userId && p.payPeriodStart.startsWith(month));
}

// Shared calc used by both the director's generation form (pre-fill, still
// editable there) and self-service generation (used as-is, no editing —
// self-declared deductions would let someone influence their own net pay).
// EPF, SOCSO, EIS and PCB: the person's own switch (Team > Pay settings).
// Not set yet: salesmen off (Dec 2026), everyone else on.
export function hasStatutoryDeductions(user: Pick<User, 'role' | 'statutoryDeductions'>): boolean {
  return user.statutoryDeductions ?? user.role !== 'salesperson';
}

// Never sets onProbation — that's an employer decision, not something
// self-service exposes.
export function computePayslipDraft(opts: {
  user: User;
  month: string; // 'YYYY-MM'
  salesCommission: number; // caller computes from cars/customers for this user+month
  campaignBonus?: number; // confirmed campaign earnings; already allocated, never prorated again
  directorFee?: { usedCar: number; garage: number; usedCarAllowance?: number; garageAllowance?: number }; // a director's typed pay for the month
}): Pick<Payslip,
  'userId' | 'payPeriodStart' | 'payPeriodEnd' |
  'basicSalary' | 'salesCommission' | 'performanceBonus' | 'allowance' | 'garageFee' | 'garageAllowance' |
  'epfEmployee' | 'socsoEmployee' | 'eisEmployee' | 'pcbTax' | 'otherDeduction' |
  'epfEmployer' | 'socsoEmployer' | 'eisEmployer'
> {
  const { user, month, salesCommission } = opts;
  const isFullTime = isFullTimeIn(user, month);
  // Prorated for whichever month they joined in — e.g. joining on the 6th of
  // a 30-day month means 25/30 of the full monthly rate for that one month.
  const proration = getProrationFactor(user, month);
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const fee = user.role === 'director' ? opts.directorFee : undefined;
  const basicSalary = fee ? round2(fee.usedCar) : isFullTime ? round2((user.basicSalary ?? 0) * proration) : 0;
  const garageFee = fee ? round2(fee.garage) : 0;
  const allowance = fee ? round2(fee.usedCarAllowance ?? 0) : isFullTime ? round2((user.allowance ?? 0) * proration) : 0;
  const garageAllowance = fee ? round2(fee.garageAllowance ?? 0) : 0;
  const boostActive = isFullTime && !!user.temporaryBoost && !!user.temporaryBoostUntil && month <= user.temporaryBoostUntil;
  const performanceBonus = (isFullTime ? round2(((user.salaryIncrement ?? 0) + (boostActive ? user.temporaryBoost! : 0)) * proration) : 0) + (opts.campaignBonus ?? 0);
  const wage = basicSalary + allowance;
  const grossTaxable = basicSalary + salesCommission + performanceBonus + allowance;
  // Freelance months (before joining): never EPF, SOCSO, EIS or PCB.
  const deduct = isFullTime && hasStatutoryDeductions(user);
  const epfEmployee = deduct ? calcEpfEmployee(wage) : 0;
  const [year, monthNum] = month.split('-');
  return {
    userId: user.id,
    payPeriodStart: `${month}-01`,
    // UTC: local midnight in Malaysia turned into the day before (29 Jun, not 30 Jun).
    payPeriodEnd: `${month}-${String(new Date(Date.UTC(Number(year), Number(monthNum), 0)).getUTCDate()).padStart(2, '0')}`,
    basicSalary, salesCommission, performanceBonus, allowance, garageFee, garageAllowance,
    epfEmployee,
    socsoEmployee: deduct ? calcSocsoEmployee(wage) : 0,
    eisEmployee: deduct ? calcEisEmployee(wage) : 0,
    epfEmployer: deduct ? calcEpfEmployer(wage) : 0,
    socsoEmployer: deduct ? calcSocsoEmployer(wage) : 0,
    eisEmployer: deduct ? calcEisEmployer(wage) : 0,
    pcbTax: deduct ? calcPcbTax(grossTaxable, epfEmployee) : 0,
    otherDeduction: 0,
  };
}

// YTD for a payslip is frozen to periods up through that payslip's own
// month, not every payslip that happens to share the calendar year —
// reprinting an earlier month's payslip after later ones exist must still
// show that earlier month's YTD, not totals pulled forward from later months.
export function computeYtdForPayslip(payslips: Payslip[], userId: string, uptoPayPeriodStart: string) {
  const year = uptoPayPeriodStart.slice(0, 4);
  const relevant = payslips.filter(
    (p) => p.userId === userId && p.payPeriodStart.startsWith(year) && p.payPeriodStart <= uptoPayPeriodStart
  );
  const grossPay = relevant.reduce((s, p) => s + p.basicSalary + p.salesCommission + p.performanceBonus + p.allowance + (p.garageFee ?? 0) + (p.garageAllowance ?? 0), 0);
  const deductions = relevant.reduce((s, p) => s + p.epfEmployee + p.socsoEmployee + p.eisEmployee + p.pcbTax + p.otherDeduction, 0);
  return { grossPay, deductions, netPay: grossPay - deductions };
}

export const COMPANY_INFO = {
  name: 'AutoDream',
  legalName: 'Autodream Sdn Bhd',
  tagline: 'PREMIUM USED CARS',
  address: 'Land District, Lot 74, Lorong Central Timur 3, Section 61, 93450 Kuching, Sarawak.',
  phone: '014-399 6235',
  website: 'www.autodream.com.my',
  social: 'autodream.kch',
  ssmNumber: '1656183-K',
  bankName: 'Public Bank',
  bankAccountNumber: '3248354428',
  bankAccountHolder: 'Autodream Sdn Bhd',
};

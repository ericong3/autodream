// Booking fee of a customer: keyed with the receipt, confirmed by the Director, refunded or kept.
import { InvestorFinanceError, prepareProof } from './investorFinance';
import { useStore } from '../store';
import type { ClaimMethod } from './paymentClaims';
import type { User } from '../types';

export type BookingState = 'checking' | 'confirmed' | 'in_bank' | 'old' | 'refund_asked' | 'keep_asked' | 'refund_to_pay' | 'refunded' | 'kept' | 'sent_back';
export type Booking = {
  customerId: string; state: BookingState; held: boolean; amountCents: number; claimId: string | null; paidOn: string | null; method: ClaimMethod | null;
  sentBack: string | null; rejected: string | null; cancelId: string | null; kind: 'refund' | 'keep' | null; reason: string | null;
  bankName: string | null; accountNo: string | null; accountName: string | null;
};
export type BankLine = { id: string; on: string; text: string };
export type BookingItem = Booking & { customerName: string; salesman: string | null; car: string | null; lines: BankLine[] };
export type Waiting = { items: BookingItem[]; banks: { id: string; name: string }[] };
export class BookingOff extends Error {}

export const STATE: Record<BookingState, { dot: 'ok' | 'wait' | 'bad' | ''; word: string }> = {
  checking: { dot: 'wait', word: 'Checking' }, confirmed: { dot: 'ok', word: 'Confirmed' }, in_bank: { dot: 'ok', word: 'In bank' }, old: { dot: 'wait', word: 'No receipt' },
  refund_asked: { dot: 'wait', word: 'Refund asked' }, keep_asked: { dot: 'wait', word: 'Company keeps, asked' }, refund_to_pay: { dot: 'wait', word: 'Refund to pay' },
  refunded: { dot: '', word: 'Refunded' }, kept: { dot: 'ok', word: 'Company kept' }, sent_back: { dot: 'bad', word: 'Sent back' },
};
export const canCancel = (b: Booking) => ['confirmed', 'in_bank', 'old'].includes(b.state);
export const canUseBooking = (user?: User | null) => !!user && ['director', 'admin', 'salesperson'].includes(user.role);
export const isHeldError = (e: unknown) => /BOOKING_HELD/.test(String((e as Error)?.message ?? ''));

export async function bookingRequest<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch('/api/garage/sales', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Garage-Building': '1' }, body: JSON.stringify({ ...data, scope: 'booking_fee', action }) });
  } catch { throw new InvestorFinanceError('No connection. Try again.', 'NETWORK', 0, true); }
  const result = await response.json().catch(() => null);
  if (result?.error?.code === 'SETUP') throw new BookingOff(result.error.message);
  if (!response.ok || !result || typeof result !== 'object') throw new Error(result?.error?.message || 'Could not save. Try again.');
  return result as T;
}

/** The screens read the booking fee from the customer, so keep that copy the same as the database. */
function keep(b: Booking | null, id: string) {
  useStore.setState((s) => ({ customers: s.customers.map((c) => (c.id !== id ? c : b?.held
    ? { ...c, bookingFee: b.amountCents / 100, bookingFeeClaimed: b.claimId ? true : c.bookingFeeClaimed }
    : { ...c, bookingFee: undefined, bookingFeeClaimed: undefined, bookingFeeLocked: undefined, bookingFeeRecordedAt: undefined, bookingFeeReceiptUrl: undefined, bookingFeeDepositReceiptUrl: undefined })) }));
}
export async function bookingAct(action: string, customerId: string, data: Record<string, unknown> = {}): Promise<Booking | null> {
  const { booking } = await bookingRequest<{ booking: Booking | null }>(action, { ...data, customerId });
  keep(booking, customerId);
  return booking;
}
export async function sendBooking(customerId: string, input: { amountCents: number; paidOn: string; method: ClaimMethod; requestId: string }, file: File) {
  return bookingAct('submit', customerId, { ...input, ...(await prepareProof(file)) });
}
export const listBookings = async () => {
  const { bookings } = await bookingRequest<{ bookings: Booking[] }>('list');
  return Object.fromEntries(bookings.map((b) => [b.customerId, b])) as Record<string, Booking>;
};
export async function openReceipt(customerId: string) {
  // Opened first, so a phone does not block it as a pop-up.
  const tab = window.open('', '_blank');
  try {
    const { url } = await bookingRequest<{ url: string }>('open_slip', { customerId });
    if (tab) { tab.opener = null; tab.location.href = url; } else window.location.href = url;
  } catch (e) { tab?.close(); throw e; }
}

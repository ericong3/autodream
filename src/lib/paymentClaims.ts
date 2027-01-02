// Customer payments keyed by the salesman with the slip; the Director confirms them.
import { investorRequest, prepareProof } from './investorFinance';
import type { MoneyLine, OwedIn } from './soldCarPage';

export type ClaimPiece = 'deposit' | 'down' | 'balance' | 'other';
export type ClaimMethod = 'transfer' | 'card' | 'cash';
export const CLAIM_METHODS: { id: ClaimMethod; label: string }[] = [{ id: 'transfer', label: 'Transfer' }, { id: 'card', label: 'Card' }, { id: 'cash', label: 'Cash' }];
export const PIECE_LABEL: Record<ClaimPiece, string> = { deposit: 'Deposit', down: 'Down payment', balance: 'Balance', other: 'Other' };
export const METHOD_LABEL: Record<ClaimMethod, string> = { transfer: 'Transfer', card: 'Card', cash: 'Cash' };

export type PaymentClaim = {
  id: string; carId: string; piece: ClaimPiece; amountCents: number; paidOn: string; method: ClaimMethod; note: string;
  slipName: string; submittedBy: string | null; submittedAt: string; state: 'waiting' | 'confirmed' | 'sent_back';
  reviewedBy: string | null; reviewedAt: string | null; reason: string | null; moneyId: string | null; carPlate: string | null; carName: string | null;
  customerId?: string | null; customerName?: string | null;   // a booking fee: answered in Booking fees
};
export type MyClaimCar = { carId: string; owed: OwedIn[]; money: MoneyLine[]; claims: PaymentClaim[] };

export function claimRequest<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  return investorRequest<T>(action, { ...data, scope: 'payment_claims' });
}
export async function submitClaim(input: { carId: string; piece: ClaimPiece; amountCents: number; paidOn: string; method: ClaimMethod; note: string; requestId: string }, file: File) {
  const proof = await prepareProof(file);
  return claimRequest<{ claim: PaymentClaim }>('submit', { ...input, ...(input.note.trim() ? {} : { note: undefined }), ...proof });
}

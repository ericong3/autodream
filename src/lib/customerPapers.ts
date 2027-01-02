import { supabase } from './supabase';
import type { Customer, User } from '../types';

export type Paper = { id: string; fileName: string; pages: number | null; sizeBytes: number; savedAt: string; by: string | null };
export type PaperCopy = { type: 'applicant' | 'guarantor'; fileName: string; filePath: string };
export class PapersOff extends Error {}

async function ask<T>(action: string, data: Record<string, unknown>): Promise<T> {
  const response = await fetch('/api/garage/sales', { method: 'POST', credentials: 'same-origin', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Garage-Building': '1' }, body: JSON.stringify({ scope: 'customer_papers', action, ...data }) });
  const result = await response.json().catch(() => null);
  if (result?.error?.code === 'SETUP') throw new PapersOff(result.error.message);
  if (!response.ok || !result || typeof result !== 'object') throw new Error(result?.error?.message || 'Could not reach the papers. Try again.');
  return result;
}

export const canUsePapers = (user?: User | null) => !!user && ['director', 'admin', 'salesperson'].includes(user.role);
/** Still on the board: not dead, binned or delivered. */
export const isActiveCustomer = (c: Customer) => !c.isDead && !c.isTrashed && !c.delivered;
export const activeCustomers = (customers: Customer[], user: User) =>
  customers.filter((c) => isActiveCustomer(c) && (user.role !== 'salesperson' || c.assignedSalesId === user.id));

export const listPapers = async (customerId: string) => (await ask<{ papers: Paper[] }>('list', { customerId })).papers;
export const paperLink = async (id: string) => (await ask<{ url: string }>('open', { id })).url;
export const removePaper = (id: string) => ask('remove', { id });
export const copyPapers = async (customerId: string, caseId: string, papers: { id: string; type: 'applicant' | 'guarantor' }[]) =>
  (await ask<{ files: PaperCopy[] }>('copy', { customerId, caseId, papers })).files;

export async function addPaper(customerId: string, file: Blob, fileName: string, pages?: number) {
  if (file.size > 40 * 1024 * 1024) throw new Error('The file is too big (40 MB at most).');
  const place = await ask<{ id: string; path: string; token: string }>('start', { customerId, fileName, sizeBytes: file.size, ...(pages ? { pages } : {}) });
  const { error } = await supabase.storage.from('customer-papers').uploadToSignedUrl(place.path, place.token, file, { contentType: 'application/pdf' });
  if (error) throw new Error('The file did not upload. Try again.');
  await ask('finish', { id: place.id });
}

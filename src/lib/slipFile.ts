// A slip link from the server works for 60 seconds only. Download the file once
// and keep it in this tab, so it never expires while the Director works.
export type SlipFile = { url: string; pdf: boolean };

/** PDF or photo from the file itself (a PDF starts with "%PDF"). */
export function looksLikePdf(head: Uint8Array): boolean {
  return head.length >= 4 && head[0] === 0x25 && head[1] === 0x50 && head[2] === 0x44 && head[3] === 0x46;
}

export async function downloadSlip(link: string): Promise<SlipFile> {
  const r = await fetch(link, { cache: 'no-store' });
  if (!r.ok) throw new Error('Slip not found');
  const blob = await r.blob();
  if (!blob.size) throw new Error('Slip not found');
  const pdf = looksLikePdf(new Uint8Array(await blob.slice(0, 4).arrayBuffer()));
  return { url: URL.createObjectURL(pdf ? new Blob([blob], { type: 'application/pdf' }) : blob), pdf };
}

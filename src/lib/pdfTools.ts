// PDF tools engine. Everything happens in this browser tab; no file is sent anywhere.
// The PDF libraries load only when a file is opened.
import type { PDFDocumentProxy, PDFWorker } from 'pdfjs-dist';
import type { PDFPage } from 'pdf-lib';

export type PdfSource = { id: string; name: string; kind: 'pdf' | 'photo'; pages: number; file: Blob; password?: string; width: number; height: number };
export type PdfPage = { id: string; source: string; index: number; turn: number };

export class NeedsPassword extends Error { constructor(public wrong: boolean) { super('This PDF has a password.'); } }

const A4 = { short: 595.28, long: 841.89 };
const PHOTO_MAX = 2000; // long side in dots: clear to read, small to send
const views = new Map<string, PDFDocumentProxy>();
const thumbs = new Map<string, Promise<string>>();
let worker: PDFWorker | null = null;

async function pdfjs() {
  const lib = await import('pdfjs-dist');
  lib.GlobalWorkerOptions.workerSrc = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
  worker ??= new lib.PDFWorker();
  return lib;
}

const toJpeg = (canvas: HTMLCanvasElement, quality: number) => new Promise<Blob>((done, fail) =>
  canvas.toBlob((b) => (b ? done(b) : fail(new Error('Could not read this page.'))), 'image/jpeg', quality));

/** Opens one file. Photos are turned the right way up and made lighter. */
export async function openFile(file: File, password?: string): Promise<PdfSource> {
  const id = crypto.randomUUID();
  const head = new Uint8Array(await file.slice(0, 1024).arrayBuffer());
  const isPdf = String.fromCharCode(...head).includes('%PDF-');
  if (isPdf) {
    const lib = await pdfjs();
    try {
      const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()), password, worker: worker! }).promise;
      views.set(id, doc);
      return { id, name: file.name, kind: 'pdf', pages: doc.numPages, file, password, width: 0, height: 0 };
    } catch (e) {
      if ((e as Error)?.name === 'PasswordException') throw new NeedsPassword(password !== undefined);
      throw new Error(`Could not open ${file.name}`);
    }
  }
  let bitmap: ImageBitmap;
  try { bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
  catch { throw new Error(`Could not open ${file.name}. Use PDF, JPG or PNG.`); }
  const scale = Math.min(1, PHOTO_MAX / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const draw = canvas.getContext('2d')!;
  draw.fillStyle = '#fff'; draw.fillRect(0, 0, canvas.width, canvas.height);
  draw.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { id, name: file.name, kind: 'photo', pages: 1, file: await toJpeg(canvas, 0.85), width: canvas.width, height: canvas.height };
}

export const pagesOf = (s: PdfSource): PdfPage[] => Array.from({ length: s.pages }, (_, index) => ({ id: crypto.randomUUID(), source: s.id, index, turn: 0 }));

async function drawPage(doc: PDFDocumentProxy, index: number, longSide: number, quality: number) {
  const page = await doc.getPage(index + 1);
  const size = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: longSide / Math.max(size.width, size.height) });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
  await page.render({ canvasContext: canvas.getContext('2d')!, viewport }).promise;
  page.cleanup();
  const blob = await toJpeg(canvas, quality);
  canvas.width = 0; // frees the memory straight away on phones
  return { blob, width: size.width, height: size.height };
}

// Small pictures are made one at a time, so the page stays smooth.
let line: Promise<unknown> = Promise.resolve();
export function thumbnail(s: PdfSource, index: number): Promise<string> {
  const key = `${s.id}:${index}`;
  let t = thumbs.get(key);
  if (!t) {
    const make = async () => {
      if (s.kind === 'photo') return URL.createObjectURL(s.file);
      const doc = views.get(s.id);
      if (!doc) throw new Error('Closed');
      return URL.createObjectURL((await drawPage(doc, index, 420, 0.8)).blob);
    };
    t = line.then(make);
    line = t.catch(() => undefined);
    thumbs.set(key, t);
  }
  return t;
}

/** Forgets every file. */
export function closeAll() {
  for (const t of thumbs.values()) t.then((u) => URL.revokeObjectURL(u)).catch(() => undefined);
  thumbs.clear();
  for (const d of views.values()) void d.destroy();
  views.clear();
}

/** Joins the pages, in order, into one PDF. */
export async function makePdf(pages: PdfPage[], sources: PdfSource[]): Promise<Blob> {
  const { PDFDocument, degrees } = await import('pdf-lib');
  const out = await PDFDocument.create();
  const ready = new Map<string, PDFPage>();
  for (const s of sources.filter((x) => x.kind === 'pdf')) {
    const wanted = pages.filter((p) => p.source === s.id);
    if (!wanted.length) continue;
    let original = null;
    // A locked PDF (many bank statements are) can't be copied, so its pages go in as clear pictures.
    try { original = await PDFDocument.load(await s.file.arrayBuffer(), { updateMetadata: false }); } catch { /* pictures below */ }
    if (original) {
      const copies = await out.copyPages(original, wanted.map((p) => p.index));
      wanted.forEach((p, i) => ready.set(p.id, copies[i]));
    }
  }
  for (const p of pages) {
    const s = sources.find((x) => x.id === p.source)!;
    let page = ready.get(p.id);
    if (page) out.addPage(page);
    else if (s.kind === 'pdf') {
      const doc = views.get(s.id);
      if (!doc) throw new Error(`Add ${s.name} again.`);
      const pic = await drawPage(doc, p.index, PHOTO_MAX, 0.85);
      page = out.addPage([pic.width, pic.height]);
      page.drawImage(await out.embedJpg(await pic.blob.arrayBuffer()), { x: 0, y: 0, width: pic.width, height: pic.height });
    } else {
      const wide = s.width > s.height;
      const w = wide ? A4.long : A4.short, h = wide ? A4.short : A4.long, edge = 24;
      const fit = Math.min((w - edge * 2) / s.width, (h - edge * 2) / s.height);
      page = out.addPage([w, h]);
      page.drawImage(await out.embedJpg(await s.file.arrayBuffer()), { x: (w - s.width * fit) / 2, y: (h - s.height * fit) / 2, width: s.width * fit, height: s.height * fit });
    }
    if (p.turn) page.setRotation(degrees((page.getRotation().angle + p.turn) % 360));
  }
  return new Blob([await out.save({ useObjectStreams: true }) as unknown as ArrayBuffer], { type: 'application/pdf' });
}

export const pdfName = (name: string) => `${name.replace(/\.pdf$/i, '').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100) || 'Documents'}.pdf`;
export const fileSize = (bytes: number) => bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;

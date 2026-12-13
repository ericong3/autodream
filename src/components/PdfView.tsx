// Shows a PDF slip right on the page (first pages as pictures), on phone and computer.
// The PDF library loads only when a PDF is shown.
import { useEffect, useRef, useState, type ReactNode } from 'react';

const MAX_PAGES = 3;

export default function PdfView({ url, small = false, fallback }: { url: string; small?: boolean; fallback?: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<'loading' | 'ok' | 'error'>('loading');

  useEffect(() => {
    let stop = false;
    const host = box.current;
    if (!host) return;
    host.replaceChildren();
    setState('loading');
    (async () => {
      const pdfjs = await import('pdfjs-dist');
      const worker = (await import('pdfjs-dist/build/pdf.worker.min.mjs?url')).default;
      pdfjs.GlobalWorkerOptions.workerSrc = worker;
      const doc = await pdfjs.getDocument({ url }).promise;
      const pages = small ? 1 : Math.min(doc.numPages, MAX_PAGES);
      const width = Math.max(200, host.clientWidth || 300);
      for (let n = 1; n <= pages && !stop; n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const scale = (width / base.width) * Math.min(2, window.devicePixelRatio || 1);
        const view = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = Math.floor(view.width);
        canvas.height = Math.floor(view.height);
        canvas.style.width = '100%';
        await page.render({ canvasContext: canvas.getContext('2d')!, viewport: view }).promise;
        if (!stop) host.appendChild(canvas);
      }
      if (!stop) setState('ok');
    })().catch(() => { if (!stop) setState('error'); });
    return () => { stop = true; };
  }, [url, small]);

  return <div className="mi-pdf">
    <div ref={box} className="mi-pdf-pages" />
    {state === 'loading' && <span className="mi-mut">Loading PDF…</span>}
    {state === 'error' && (fallback ?? <span className="mi-mut">Could not show the PDF</span>)}
  </div>;
}

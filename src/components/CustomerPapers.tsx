import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { FileText, Loader2, Plus, Trash2 } from 'lucide-react';
import { addPaper, listPapers, paperLink, PapersOff, removePaper, type Paper } from '../lib/customerPapers';
import { fileSize, makePdf, NeedsPassword, openFile, pagesOf, pdfName } from '../lib/pdfTools';
import { toast } from '../utils/toast';
import '../pages/pdf-tools.css';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-MY', { day: 'numeric', month: 'short' });

/** The customer's own papers, before and after any loan case. */
export default function CustomerPapers({ customerId, canAdd, tools = true }: { customerId: string; canAdd: boolean; tools?: boolean }) {
  const [papers, setPapers] = useState<Paper[] | null>(null);
  const [problem, setProblem] = useState('');
  const [off, setOff] = useState(false);
  const [busy, setBusy] = useState('');
  const [asking, setAsking] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const current = useRef(customerId);
  current.current = customerId;

  const load = useCallback(async () => {
    try {
      const list = await listPapers(customerId);
      if (current.current === customerId) { setPapers(list); setProblem(''); }
    } catch (e) {
      if (current.current !== customerId) return;
      if (e instanceof PapersOff) setOff(true); else setProblem((e as Error).message);
    }
  }, [customerId]);
  useEffect(() => { setPapers(null); setProblem(''); setAsking(''); void load(); }, [load]);

  const run = async (key: string, job: () => Promise<unknown>) => {
    setBusy(key);
    try { await job(); } catch (e) { toast.error((e as Error).message); }
    finally { setBusy(''); }
  };
  const add = (files: File[]) => run('add', async () => {
    try {
      for (const file of files) {
        // A photo becomes a PDF; a PDF is kept exactly as it is, locked or not.
        let body: Blob = file, pages: number | undefined;
        try {
          const source = await openFile(file);
          pages = source.pages;
          if (source.kind === 'photo') body = await makePdf(pagesOf(source), [source]);
        } catch (e) { if (!(e instanceof NeedsPassword)) throw e; }
        await addPaper(customerId, body, pdfName(file.name.replace(/\.(jpe?g|png|webp|heic)$/i, '')), pages);
      }
    } finally { await load(); }
  });
  const open = (p: Paper) => run(p.id, async () => {
    const a = document.createElement('a');
    a.href = await paperLink(p.id); a.target = '_blank'; a.rel = 'noopener'; a.click();
  });
  const remove = (p: Paper) => run(p.id, async () => { await removePaper(p.id); setAsking(''); await load(); });

  if (off) return null;
  return (
    <section className="pt pt-glass pt-papers" aria-label="Papers">
      <div className="pt-papers-head">
        <h3>Papers</h3>
        {canAdd && tools && <Link className="pt-round" to={`/pdf-tools?customer=${encodeURIComponent(customerId)}`}>PDF tools</Link>}
        {canAdd && <button type="button" className="pt-round" disabled={!!busy} onClick={() => input.current?.click()}>
          {busy === 'add' ? <Loader2 size={15} className="animate-spin" /> : <Plus size={15} />}Add
        </button>}
        <input ref={input} type="file" hidden multiple accept="application/pdf,image/*" aria-label="Add papers"
          onChange={(e) => { const files = [...(e.target.files ?? [])]; e.target.value = ''; if (files.length) void add(files); }} />
      </div>
      {problem && <p role="alert" className="pt-bad">{problem}</p>}
      {!papers && !problem && <p className="pt-sub">Loading…</p>}
      {papers?.length === 0 && <p className="pt-sub">None yet</p>}
      {papers?.map((p) => (
        <div key={p.id} className="pt-paper">
          <button type="button" className="pt-paper-open" disabled={!!busy} onClick={() => void open(p)}>
            <FileText size={17} />
            <span>{p.fileName}<small>{[day(p.savedAt), p.pages && `${p.pages} page${p.pages > 1 ? 's' : ''}`, fileSize(p.sizeBytes)].filter(Boolean).join(' · ')}</small></span>
          </button>
          {asking === p.id ? <>
            <button type="button" className="pt-round pt-red" disabled={!!busy} onClick={() => void remove(p)}>Delete</button>
            <button type="button" className="pt-round" onClick={() => setAsking('')}>Keep</button>
          </> : <button type="button" className="pt-icon" aria-label={`Delete ${p.fileName}`} disabled={!!busy} onClick={() => setAsking(p.id)}><Trash2 size={16} /></button>}
        </div>
      ))}
    </section>
  );
}

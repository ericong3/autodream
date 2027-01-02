import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { DndContext, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors, type DragEndEvent } from '@dnd-kit/core';
import { SortableContext, arrayMove, rectSortingStrategy, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Camera, Download, Loader2, Plus, RotateCw, Share2, Trash2, UserPlus } from 'lucide-react';
import { useStore } from '../store';
import type { Customer } from '../types';
import CustomerPapers from '../components/CustomerPapers';
import { activeCustomers, addPaper, canUsePapers } from '../lib/customerPapers';
import { closeAll, fileSize, makePdf, NeedsPassword, openFile, pagesOf, pdfName, thumbnail, type PdfPage, type PdfSource } from '../lib/pdfTools';
import { toast } from '../utils/toast';
import './pdf-tools.css';

const STAGE: Record<Customer['leadStatus'], string> = { contacted: 'Contacted', test_drive: 'Test Drive', follow_up: 'Follow Up', loan_submitted: 'Loan' };
const stage = (c: Customer) => (c.cashWorkOrder || c.loanWorkOrder ? 'Confirmed' : STAGE[c.leadStatus] ?? '');
const plural = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

export default function PdfTools() {
  const user = useStore((s) => s.currentUser)!;
  const customers = useStore((s) => s.customers);
  const cars = useStore((s) => s.cars);
  const [params] = useSearchParams();
  const [step, setStep] = useState<'add' | 'pages' | 'ready' | 'customer' | 'saved'>('add');
  const [sources, setSources] = useState<PdfSource[]>([]);
  const [pages, setPages] = useState<PdfPage[]>([]);
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [locked, setLocked] = useState<{ file: File; wrong: boolean }[]>([]);
  const [password, setPassword] = useState('');
  const [pdf, setPdf] = useState<Blob | null>(null);
  const [name, setName] = useState('');
  const [search, setSearch] = useState('');
  const [customerId, setCustomerId] = useState(params.get('customer') ?? '');
  const files = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 200, tolerance: 8 } }));

  useEffect(() => closeAll, []);

  const mine = useMemo(() => (canUsePapers(user) ? activeCustomers(customers, user) : []), [customers, user]);
  const carOf = (c: Customer) => cars.find((x) => x.id === (c.cashWorkOrder?.carId ?? c.loanWorkOrder?.carId ?? c.interestedCarId));
  const carText = (c: Customer) => { const car = carOf(c); return car ? [car.make, car.model, car.carPlate].filter(Boolean).join(' ') : c.phone; };
  const found = mine.filter((c) => `${c.name} ${c.phone} ${carText(c)}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => Number(b.id === params.get('customer')) - Number(a.id === params.get('customer')) || (b.lastActionAt ?? b.createdAt).localeCompare(a.lastActionAt ?? a.createdAt)).slice(0, 40);
  const customer = mine.find((c) => c.id === customerId);

  const take = (s: PdfSource) => {
    setSources((x) => [...x, s]); setPages((x) => [...x, ...pagesOf(s)]); setStep('pages');
    setName((n) => n || s.name.replace(/\.[a-z0-9]{2,5}$/i, ''));
  };
  const add = async (list: File[]) => {
    if (!list.length) return;
    setBusy('open');
    for (const file of list) {
      try { take(await openFile(file)); }
      catch (e) { if (e instanceof NeedsPassword) setLocked((l) => [...l, { file, wrong: false }]); else toast.error((e as Error).message); }
    }
    setBusy('');
  };
  const unlock = async () => {
    const { file } = locked[0];
    setBusy('open');
    try { take(await openFile(file, password)); setLocked((l) => l.slice(1)); }
    catch (e) { if (e instanceof NeedsPassword) setLocked((l) => [{ file, wrong: true }, ...l.slice(1)]); else { toast.error((e as Error).message); setLocked((l) => l.slice(1)); } }
    setPassword(''); setBusy('');
  };
  const pick = (id: string) => setChosen((x) => { const n = new Set(x); if (!n.delete(id)) n.add(id); return n; });
  const keep = (yes: boolean) => { setPages((x) => x.filter((p) => chosen.has(p.id) === yes)); setChosen(new Set()); };
  const moved = ({ active, over }: DragEndEvent) => { if (over && active.id !== over.id) setPages((x) => arrayMove(x, x.findIndex((p) => p.id === active.id), x.findIndex((p) => p.id === over.id))); };
  const make = async () => {
    setBusy('make');
    try { setPdf(await makePdf(pages, sources)); setStep('ready'); }
    catch (e) { toast.error((e as Error).message || 'Could not make the PDF. Try fewer pages.'); }
    setBusy('');
  };
  const asFile = () => new File([pdf!], pdfName(name), { type: 'application/pdf' });
  const download = () => {
    const url = URL.createObjectURL(pdf!), a = document.createElement('a');
    a.href = url; a.download = pdfName(name); a.click(); setTimeout(() => URL.revokeObjectURL(url), 60000);
  };
  const canShare = useMemo(() => !!pdf && !!navigator.canShare?.({ files: [new File([pdf], 'a.pdf', { type: 'application/pdf' })] }), [pdf]);
  const share = () => navigator.share({ files: [asFile()] }).catch((e) => { if (e?.name !== 'AbortError') toast.error('Could not share. Use Download.'); });
  const save = async () => {
    setBusy('save');
    try { await addPaper(customer!.id, pdf!, pdfName(name), pages.length); setStep('saved'); }
    catch (e) { toast.error((e as Error).message); }
    setBusy('');
  };
  const fresh = () => { closeAll(); setSources([]); setPages([]); setChosen(new Set()); setPdf(null); setName(''); setSearch(''); setStep('add'); };
  const spin = (key: string, icon: React.ReactNode) => (busy === key ? <Loader2 size={18} className="animate-spin" /> : icon);

  return (
    <div className="pt pt-page">
      <input ref={files} type="file" hidden multiple accept="application/pdf,image/*" aria-label="Files" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; void add(l); }} />
      <input ref={camera} type="file" hidden accept="image/*" capture="environment" aria-label="Camera" onChange={(e) => { const l = [...(e.target.files ?? [])]; e.target.value = ''; void add(l); }} />

      {locked.length > 0 && <form className="pt-glass pt-lock" onSubmit={(e) => { e.preventDefault(); void unlock(); }}>
        <label htmlFor="pt-password">{locked[0].file.name}<small className={locked[0].wrong ? 'pt-bad' : 'pt-sub'}>{locked[0].wrong ? 'Wrong password' : 'Needs its password'}</small></label>
        <input id="pt-password" className="pt-input" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
        <button className="pt-round" disabled={!password || !!busy}>Open</button>
        <button type="button" className="pt-round" onClick={() => { setLocked((l) => l.slice(1)); setPassword(''); }}>Skip</button>
      </form>}

      {step === 'add' && <>
        <header className="pt-head"><h1>PDF tools</h1></header>
        <div className="pt-glass pt-drop" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); void add([...e.dataTransfer.files]); }}>
          <p className="pt-big">PDF or photo</p>
          <button type="button" className="pt-btn pt-gold" disabled={!!busy} onClick={() => files.current?.click()}>{spin('open', <Plus size={18} />)}Add files</button>
          <button type="button" className="pt-btn pt-plain md:!hidden" disabled={!!busy} onClick={() => camera.current?.click()}><Camera size={18} />Camera</button>
          <p className="pt-sub">Nothing is saved</p>
        </div>
      </>}

      {step === 'pages' && <>
        <header className="pt-head"><h1>{plural(pages.length)}</h1>
          <button type="button" className="pt-round md:!hidden" aria-label="Camera" disabled={!!busy} onClick={() => camera.current?.click()}><Camera size={17} /></button>
          <button type="button" className="pt-round" disabled={!!busy} onClick={() => files.current?.click()}>{spin('open', <Plus size={17} />)}Add</button>
        </header>
        <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={moved}>
          <SortableContext items={pages.map((p) => p.id)} strategy={rectSortingStrategy}>
            <div className="pt-grid">{pages.map((p, i) => <Tile key={p.id} page={p} number={i + 1} source={sources.find((s) => s.id === p.source)!} chosen={chosen.has(p.id)} onPick={() => pick(p.id)} />)}</div>
          </SortableContext>
        </DndContext>
        <div className="pt-bar">{chosen.size > 0 ? <>
          <button type="button" className="pt-btn pt-plain" onClick={() => setPages((x) => x.map((p) => (chosen.has(p.id) ? { ...p, turn: (p.turn + 90) % 360 } : p)))}><RotateCw size={16} />Turn</button>
          <button type="button" className="pt-btn pt-plain" onClick={() => keep(true)}>Keep only {chosen.size}</button>
          <button type="button" className="pt-btn pt-plain pt-red" onClick={() => keep(false)}><Trash2 size={16} />Remove</button>
        </> : <button type="button" className="pt-btn pt-gold" disabled={!pages.length || !!busy} onClick={() => void make()}>{spin('make', null)}Make PDF</button>}</div>
      </>}

      {step === 'ready' && pdf && <>
        <header className="pt-head"><h1>Ready</h1><button type="button" className="pt-round" onClick={() => setStep('pages')}>Back</button></header>
        <div className="pt-mid">
          <div className="pt-glass pt-card"><p className="pt-count">{pages.length}</p><p className="pt-sub">page{pages.length === 1 ? '' : 's'} · {fileSize(pdf.size)}</p>
            <input className="pt-input" aria-label="File name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} /></div>
          <button type="button" className="pt-btn pt-gold" onClick={download}><Download size={18} />Download</button>
          {canShare && <button type="button" className="pt-btn pt-plain" onClick={() => void share()}><Share2 size={18} />Share</button>}
          {canUsePapers(user) && <button type="button" className="pt-btn pt-plain" onClick={() => setStep('customer')}><UserPlus size={18} />Add to customer</button>}
          <button type="button" className="pt-btn pt-quiet" onClick={fresh}>New PDF</button>
        </div>
      </>}

      {step === 'customer' && <>
        <header className="pt-head"><h1>Add to customer</h1><button type="button" className="pt-round" disabled={!!busy} onClick={() => setStep('ready')}>Back</button></header>
        <input className="pt-input" type="search" placeholder="Name or plate" aria-label="Name or plate" value={search} onChange={(e) => setSearch(e.target.value)} />
        <div className="pt-list">
          {found.map((c) => <button type="button" key={c.id} className={`pt-row${c.id === customerId ? ' is-on' : ''}`} aria-pressed={c.id === customerId} onClick={() => setCustomerId(c.id)}>
            <span>{c.name}<small>{carText(c)}</small></span><small>{stage(c)}</small></button>)}
          {!found.length && <p className="pt-sub">No active customer</p>}
        </div>
        <div className="pt-bar"><button type="button" className="pt-btn pt-gold" disabled={!customer || !!busy} onClick={() => void save()}>{spin('save', null)}Add</button></div>
      </>}

      {step === 'saved' && customer && <>
        <header className="pt-head"><h1><i className="pt-dot" />Added</h1><button type="button" className="pt-round" onClick={fresh}>New PDF</button></header>
        <p className="pt-who">{customer.name}<small>{carText(customer)} · {stage(customer)}</small></p>
        <CustomerPapers customerId={customer.id} canAdd tools={false} />
        {user.role !== 'admin' && <Link className="pt-btn pt-plain pt-after" to={`/customers?id=${encodeURIComponent(customer.id)}`}>Open customer</Link>}
      </>}
    </div>
  );
}

function Tile({ page, number, source, chosen, onPick }: { page: PdfPage; number: number; source: PdfSource; chosen: boolean; onPick: () => void }) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({ id: page.id });
  const box = useRef<HTMLButtonElement | null>(null);
  const [src, setSrc] = useState('');
  useEffect(() => {
    let stop = false;
    // Only pages on the screen get their picture made.
    const eye = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      eye.disconnect();
      thumbnail(source, page.index).then((u) => { if (!stop) setSrc(u); }).catch(() => undefined);
    }, { rootMargin: '300px' });
    if (box.current) eye.observe(box.current);
    return () => { stop = true; eye.disconnect(); };
  }, [source, page.index]);
  return (
    <button type="button" ref={(el) => { setNodeRef(el); box.current = el; }} {...listeners} onClick={onPick} aria-pressed={chosen} aria-label={`Page ${number}`}
      className={`pt-tile${chosen ? ' is-on' : ''}${isDragging ? ' is-moving' : ''}`} style={{ transform: CSS.Translate.toString(transform), transition }}>
      <span className="pt-sheet">{src ? <img src={src} alt="" draggable={false} style={{ transform: `rotate(${page.turn}deg) scale(${page.turn % 180 ? 0.7 : 1})` }} /> : <Loader2 size={18} className="animate-spin" />}</span>
      <span className="pt-num">{number}</span>
    </button>
  );
}

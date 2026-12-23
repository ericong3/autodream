// Investor page: photo cards for the investor's own cars and the cars he consigns.
import { Link } from 'react-router-dom';
import { Car as CarIcon, Pencil } from 'lucide-react';
import { useStore } from '../store';
import { calcCarNetProfitBreakdown } from '../utils/generatePayments';
import { carTitle, useInvestorQuery, type CarSummary } from '../lib/investorFinance';
import { dealerRequest, type DealerList, type DealerView } from '../lib/dealerAccounts';
import { consignFig, type CardFig } from '../lib/investorCards';
import './investorTabs.css';

export const rm = (cents: number | null | undefined) => (cents == null || !Number.isFinite(cents) ? '—' : `${cents < 0 ? '-' : ''}${Math.round(Math.abs(cents) / 100).toLocaleString('en-MY')}`);
const pct = (bp: number) => `${Math.round(bp / 100)}%`;

export function Photo({ src }: { src: string | null }) {
  return <div className="it-img">{src ? <img src={src} alt="" loading="lazy" /> : <CarIcon size={30} />}</div>;
}

type CardCar = { carId: string; plate: string | null; title: string; photo: string | null };

export function InvestorCard({ car, fig, name, note, onOpen }: { car: CardCar; fig: CardFig; name: string; note?: string; onOpen: () => void }) {
  const guess = !fig.sold, first = name.split(' ')[0] || name;
  const inv = fig.investorCents, co = fig.companyCents, loss = fig.profitCents !== null && fig.profitCents < 0;
  return (
    <button type="button" className={`it-car${guess ? ' it-guess' : ''}`} onClick={onOpen}>
      <div className="it-pic"><Photo src={car.photo} /><span className="it-pill"><i className={`it-dot ${fig.sold ? 'g' : 'o'}`} />{fig.sold ? 'Sold' : 'For sale'}</span></div>
      <div className="it-body">
        <p className="it-plate">{car.plate ?? '—'}</p>
        <p className="it-name">{car.title}{note ? ` · ${note}` : ''}</p>
        <div className="it-pr">
          <div><span>Bought</span>{rm(fig.boughtCents)}{fig.costsCents > 0 && <small>+{rm(fig.costsCents)} costs</small>}</div>
          <em>→</em>
          <div className="r"><span>{fig.sold ? 'Sold' : 'Asking'}</span>{rm(fig.sellCents)}</div>
        </div>
        {fig.profitCents === null ? <p className="it-split"><em>No asking price</em></p> : loss ? (
          <p className="it-split"><b className="red">Loss {rm(fig.profitCents)}</b><em>{first} pays</em></p>
        ) : (<>
          <div className="it-bar"><i className="t" style={{ width: `${fig.bp / 100}%` }} /><i className="c" style={{ width: `${100 - fig.bp / 100}%` }} /></div>
          <p className="it-split"><b>{first} {pct(fig.bp)} · {rm(inv)}</b><em>Company {rm(co)}</em></p>
        </>)}
      </div>
    </button>
  );
}

/** Consigned tab: cars of every dealer linked to this investor account. */
export function ConsignedTab({ actorId, potId, name }: { actorId: string; potId: string; name: string }) {
  const list = useInvestorQuery<DealerList>(`${actorId}:dealers`, () => dealerRequest<DealerList>('list'));
  const dealer = list.data?.dealers.find((d) => d.potId === potId) ?? null;
  const view = useInvestorQuery<DealerView>(dealer ? `${actorId}:dealer:${dealer.id}` : null, () => dealerRequest<DealerView>('view', { dealerId: dealer!.id }));
  const cars = useStore((s) => s.cars), customers = useStore((s) => s.customers), repairs = useStore((s) => s.repairs);
  const first = name.split(' ')[0] || name;
  if (list.loading || view.loading) return <p className="it-empty">Loading…</p>;
  if (list.error || view.error) return <p className="it-empty">Could not load. <button type="button" className="it-link" onClick={() => { void list.reload(); void view.reload(); }}>Try again</button></p>;
  if (!dealer) return <p className="it-empty">No dealer linked to {name}. Link one in Dealer accounts.</p>;
  const v = view.data;
  if (!v) return null;
  const rows = v.cars.map((c) => {
    const sc = cars.find((x) => x.id === c.carId);
    const b = sc ? calcCarNetProfitBreakdown(sc, customers, repairs) : null;
    const deal = b && b.hasDeal ? Math.round((b.dealPrice + b.addOnRevenue) * 100) : null;
    return { c, fig: consignFig(c, Math.round((sc?.purchasePrice ?? 0) * 100), deal, v.payouts.filter((p) => p.carId === c.carId)) };
  }).sort((a, b) => Number(a.fig.paid) - Number(b.fig.paid) || Number(b.fig.sold) - Number(a.fig.sold));
  return (
    <>
      <div className="it-hero">
        <div><p className="k">We owe {first}</p><p className="v">{rm(v.totals.owedCents)}</p></div>
        <div><p className="k">Paid</p><p className="v g">{rm(v.totals.paidCents)}</p></div>
        {v.totals.convertedCents > 0 && <div><p className="k">Kept as investment</p><p className="v">{rm(v.totals.convertedCents)}</p></div>}
        <div><p className="k">Cars</p><p className="v plain">{v.cars.length}</p></div>
      </div>
      {rows.length === 0 ? <p className="it-empty">No consigned cars.</p> : (
        <div className="it-grid">{rows.map(({ c, fig }) => (
          <div key={c.carId} className="it-car">
            <div className="it-pic"><Photo src={c.photo} /><span className="it-pill"><i className={`it-dot ${fig.paid ? 'g' : fig.sold ? 'o' : 'n'}`} />{fig.paid ? 'Paid' : fig.sold ? 'To pay' : 'For sale'}</span></div>
            <div className="it-body">
              <p className="it-plate">{c.plate ?? '—'}</p>
              <p className="it-name">{carTitle(c)}</p>
              <div className="it-pr">
                <div><span>Bought</span>{rm(fig.boughtCents)}</div><em>→</em>
                <div className="r"><span>{fig.sold ? 'Sold' : 'Asking'}</span>{rm(fig.sellCents)}</div>
              </div>
              <Link className="it-gets" to={fig.sold ? `/history/${c.carId}` : `/inventory/${c.carId}`}>
                <span>{first} gets</span><b>{fig.getsCents === null ? (fig.terms && fig.terms !== 'Fixed' ? fig.terms : '—') : rm(fig.getsCents)}</b><Pencil size={12} />
              </Link>
            </div>
          </div>
        ))}</div>
      )}
    </>
  );
}

export type { CardCar, CarSummary };

import { salesCommission } from '../utils/salesCommission';
import { introAmount } from '../lib/introducer';
import { useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Car,
  TrendingUp,
  DollarSign,
  Wrench,
  Settings,
  CheckCircle2,
  ArrowRight,
  AlertTriangle,
  CalendarCheck,
  Wallet,
  HeartHandshake,
} from 'lucide-react';
import { useStore } from '../store';
import StatCard from '../components/StatCard';
import Sparkline from '../components/Sparkline';
import MyPayslipCard from '../components/MyPayslipCard';
import { formatRM } from '../utils/format';
import { calcConsignmentPayoutAmount, carPageProfit } from '../utils/generatePayments';
import { useAnimatedCounter } from '../hooks/useAnimatedCounter';
import { useAnimatedRM } from '../hooks/useAnimatedRM';
import DocTodo from '../components/DocTodo';
import { companyBankPaymentsEnabled } from '../lib/companyBankPayments';
import { ClaimsToConfirm } from '../components/ClaimReview';
import { BookingFeesCard } from './BookingFees';

export default function Dashboard() {
  const cars = useStore((s) => s.cars);
  const repairs = useStore((s) => s.repairs);
  const customers = useStore((s) => s.customers);
  const testDrives = useStore((s) => s.testDrives);
  const currentUser = useStore((s) => s.currentUser);
  const navigate = useNavigate();

  const isDirector = currentUser?.role === 'director' || currentUser?.role === 'admin';
  const todayStr = new Date().toISOString().slice(0, 10);
  const todayTestDrives = useMemo(() =>
    testDrives.filter(td =>
      td.scheduledAt.startsWith(todayStr) &&
      td.status === 'scheduled' &&
      (isDirector || td.salesId === currentUser?.id)
    ), [testDrives, todayStr, isDirector, currentUser]);

  // 15-day stock alert: cars with no leads for 15+ days
  const staleStock = useMemo(() => {
    const threshold = Date.now() - 15 * 86400000;
    return cars.filter(c => {
      if (['sold', 'delivered', 'coming_soon'].includes(c.status)) return false;
      const addedDate = new Date(c.dateAdded).getTime();
      if (addedDate > threshold) return false;
      const hasLead = customers.some(cust => cust.interestedCarId === c.id);
      return !hasLead;
    });
  }, [cars, customers]);

  const soldCars = cars.filter((c) => c.status === 'delivered');
  const availableCars = cars.filter((c) => c.status === 'available');

  // Total repair spend across all jobs (for workshop card)
  const totalRepairCosts = repairs
    .filter((r) => r.status === 'done')
    .reduce((sum, r) => sum + (r.actualCost ?? r.totalCost), 0);

  // Per-car P&L using the same formula as Commission and InvestorPortal —
  // shared so the Own Capital breakdown below (which needs this for
  // deal_pending cars too, not just delivered ones) stays in sync with it.
  const calcCarPL = (car: typeof cars[0]) => {
    const repairCost = repairs
      .filter((r) => r.carId === car.id && r.status === 'done')
      .reduce((s, r) => s + (r.actualCost ?? r.totalCost), 0);
    const miscCost = (car.miscCosts ?? []).reduce((s, m) => s + m.amount, 0);

    const customer = customers.find(
      (c) => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder)
    );
    const wo = customer?.loanWorkOrder ?? customer?.cashWorkOrder;
    // Same price and add-ons as the car page.
    const dealPrice = wo && wo.sellingPrice > 0
      ? wo.sellingPrice - (wo.discount ?? 0)
      : car.finalDeal?.dealPrice || car.sellingPrice;
    const addOns = (wo?.insurance ?? 0) + (wo?.bankProduct ?? 0) + (wo?.additionalItems?.reduce((s, i) => s + i.amount, 0) ?? 0);
    const disbursementCharges = (car.disbursementCharges ?? []).reduce((s, c) => s + c.amount, 0);
    const commission = salesCommission(car, customers);
    const intakeComm = car.intakeCommission ?? 0;
    const sourceComm = (car.sourceCommission ?? 0) + introAmount(car); // spotter + introducer

    // Profit = the car page's Profit. Dealer deals and staff sales are worked out
    // differently there; the gap shows as its own line so the rows still add up.
    const netCarProfit = carPageProfit(car, customers, repairs);
    const plain = dealPrice + addOns - car.purchasePrice - repairCost - miscCost - disbursementCharges - commission - intakeComm - sourceComm;
    return { car, dealPrice, addOns, repairCost, miscCost, disbursementCharges, commission, intakeComm, sourceComm, netCarProfit, adjust: netCarProfit - plain };
  };
  const soldCarData = useMemo(() => soldCars.map(calcCarPL), [soldCars, repairs, customers]);

  const totalRevenue   = soldCarData.reduce((s, d) => s + d.dealPrice, 0);
  const totalAddOns    = soldCarData.reduce((s, d) => s + d.addOns, 0);
  const totalCosts     = soldCarData.reduce((s, d) => s + d.car.purchasePrice, 0);
  const soldRepairs    = soldCarData.reduce((s, d) => s + d.repairCost, 0);
  const soldMisc       = soldCarData.reduce((s, d) => s + d.miscCost, 0);
  const totalDisbCharges = soldCarData.reduce((s, d) => s + d.disbursementCharges, 0);
  const totalAdjust    = soldCarData.reduce((s, d) => s + d.adjust, 0);
  const totalCommission = soldCarData.reduce((s, d) => s + d.commission, 0);
  const totalIntakeComm = soldCarData.reduce((s, d) => s + d.intakeComm, 0);
  const totalSourceComm = soldCarData.reduce((s, d) => s + d.sourceComm, 0);
  const netProfit      = soldCarData.reduce((s, d) => s + d.netCarProfit, 0);

  // ── Own Capital ──────────────────────────────────────────
  // What's actually tied up as the director's own money right now.
  // "Sold" here means delivered OR deal_pending — a deal_pending car
  // already has a confirmed deal (the price, and therefore the purchase
  // price recovery + profit, are locked in), it just hasn't physically
  // changed hands yet, so it belongs with the other not-yet-disbursed cars,
  // not in the true-unsold bucket. Unsold own cars (no deal locked in at
  // all): the full purchase price hasn't come back at all yet. Sold own
  // cars still awaiting disbursement: NO money has landed yet either, so
  // both the purchase price and the net profit on top are still
  // outstanding. Once disbursement lands (moneyReceived), the car drops
  // out entirely — the capital has cycled back. Incoming-consignment cars
  // (car.consignment) were never the dealership's own money, so they're
  // excluded outright.
  const capitalCommittedCars = useMemo(
    () => cars.filter(c => !c.consignment && (c.status === 'delivered' || c.status === 'deal_pending')),
    [cars]
  );
  const capitalCommittedCarData = useMemo(() => capitalCommittedCars.map(calcCarPL), [capitalCommittedCars, repairs, customers]);

  const capitalUnsoldCars = useMemo(
    () => cars
      .filter(c => !c.consignment && c.status !== 'delivered' && c.status !== 'deal_pending')
      .sort((a, b) => b.purchasePrice - a.purchasePrice),
    [cars]
  );
  const capitalUnsoldTotal = capitalUnsoldCars.reduce((s, c) => s + c.purchasePrice, 0);

  const capitalPendingDisbursement = useMemo(
    () => capitalCommittedCarData
      .filter(d => !d.car.moneyReceived)
      .map(d => ({ ...d, capitalAtStake: d.car.purchasePrice + d.netCarProfit }))
      .sort((a, b) => b.capitalAtStake - a.capitalAtStake),
    [capitalCommittedCarData]
  );
  const capitalPendingTotal = capitalPendingDisbursement.reduce((s, d) => s + d.capitalAtStake, 0);

  // ── Consignment Profit ───────────────────────────────────
  // AutoDream's own margin on consigned (dealer-owned) cars — not "our
  // capital" since we never paid for these, but it's real profit that
  // hasn't landed yet. Scoped to deals already locked in (sold, or
  // pending delivery) — not speculative unsold stock, since there's no
  // deal price to project from until a customer actually commits. Our
  // margin = deal price minus what we owe the consignor
  // (calcConsignmentPayoutAmount, same helper the Receivable/Delivered
  // flows use) minus repairs/misc/commission — netCarProfit's shape, with
  // the consignor payout standing in for purchase price since we never
  // bought the car.
  const calcConsignmentProfit = (car: typeof cars[0]) => {
    const repairCost = repairs
      .filter((r) => r.carId === car.id && r.status === 'done')
      .reduce((s, r) => s + (r.actualCost ?? r.totalCost), 0);
    const miscCost = (car.miscCosts ?? []).reduce((s, m) => s + m.amount, 0);
    const customer = customers.find((c) => c.interestedCarId === car.id && (c.cashWorkOrder || c.loanWorkOrder));
    const wo = customer?.loanWorkOrder ?? customer?.cashWorkOrder;
    const dealPrice = wo
      ? wo.sellingPrice - (wo.discount ?? 0)
      : car.finalDeal?.dealPrice ?? car.sellingPrice;
    const dealerPayout = calcConsignmentPayoutAmount(car, customers, repairs);
    const profitBeforeComm = dealPrice - dealerPayout - repairCost - miscCost;
    const commission = (car.isStaffSale || car.waiveCommission) ? 0 : 1000;
    const intakeComm = car.intakeCommission ?? 0;
    const sourceComm = (car.sourceCommission ?? 0) + introAmount(car); // spotter + introducer
    const netProfit = car.isStaffSale ? 0 : profitBeforeComm - commission - intakeComm - sourceComm;
    return { car, dealPrice, dealerPayout, netProfit };
  };

  const consignmentPendingDisbursement = useMemo(
    () => cars
      .filter(c => !!c.consignment && c.status === 'delivered' && !c.moneyReceived)
      .map(calcConsignmentProfit)
      .sort((a, b) => b.netProfit - a.netProfit),
    [cars, repairs, customers]
  );
  const consignmentPendingTotal = consignmentPendingDisbursement.reduce((s, d) => s + d.netProfit, 0);

  const consignmentPendingDelivery = useMemo(
    () => cars
      .filter(c => !!c.consignment && c.status === 'deal_pending')
      .map(calcConsignmentProfit)
      .sort((a, b) => b.netProfit - a.netProfit),
    [cars, repairs, customers]
  );
  const consignmentPendingDeliveryTotal = consignmentPendingDelivery.reduce((s, d) => s + d.netProfit, 0);

  const totalConsignmentProfit = consignmentPendingTotal + consignmentPendingDeliveryTotal;
  const animatedConsignmentProfit = useAnimatedRM(totalConsignmentProfit, 1400, 500);

  const totalOwnCapital = capitalUnsoldTotal + capitalPendingTotal;
  const animatedOwnCapital = useAnimatedRM(totalOwnCapital, 1400, 400);

  // Projected total funding if every one of these cars sells (or finishes
  // disbursing) at its current LISTED selling price rather than a
  // discounted deal price — a best-case ceiling for "how much comes back
  // in total," separate from Own Capital's cost-basis + locked-in-profit
  // total above.
  const capitalProjectedFundingTotal =
    capitalUnsoldCars.reduce((s, c) => s + c.sellingPrice, 0) +
    capitalPendingDisbursement.reduce((s, d) => s + d.car.sellingPrice, 0);
  const animatedProjectedFunding = useAnimatedRM(capitalProjectedFundingTotal, 1400, 420);

  // Animated stat card values
  const animatedInventory  = useAnimatedCounter(cars.length, 800, 0);
  const animatedSold       = useAnimatedCounter(soldCars.length, 800, 100);
  const animatedRevenue    = useAnimatedRM(totalRevenue, 1400, 200);
  const animatedNetProfit  = useAnimatedRM(netProfit, 1400, 300);

  // Last-7-days sold count for sparkline
  const last7DaysSales = useMemo(() => {
    const days = Array.from({ length: 7 }, (_, i) => {
      const d = new Date();
      d.setDate(d.getDate() - (6 - i));
      return d.toISOString().slice(0, 10);
    });
    return days.map(day =>
      soldCars.filter(c => (c.finalDeal?.submittedAt ?? c.dateAdded).startsWith(day)).length
    );
  }, [soldCars]);

  const now = new Date();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const dateStr = now.toLocaleDateString('en-MY', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

  return (
    <div className="space-y-6">

      {/* ── Page Header ─────────────────────────────────────── */}
      <div className="flex items-end justify-between">
        <div>
          <p className="text-gray-500 text-xs uppercase tracking-widest font-medium">{dateStr}</p>
          <h1 className="font-display text-white font-bold text-2xl mt-0.5">{greeting} 👋</h1>
        </div>
        <div className="hidden sm:flex items-center gap-2 text-xs text-gray-600">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.6)]" />
          Live
        </div>
      </div>

      <MyPayslipCard />

      {companyBankPaymentsEnabled && currentUser && <BookingFeesCard />}

      {companyBankPaymentsEnabled && currentUser && <ClaimsToConfirm actorId={currentUser.id} director={currentUser.role === 'director'} />}

      {companyBankPaymentsEnabled && <section className="rounded-2xl border border-white/[0.06] bg-obsidian-800/40 p-4 space-y-3">
        <div className="flex items-center justify-between"><h2 className="text-white font-semibold text-sm">My to-do · sent back by admin</h2><Link to="/payments" className="text-xs text-gold-400">All missing paperwork</Link></div>
        <DocTodo mode="director" />
      </section>}

      {/* ── Today's Test Drives ─────────────────────────────── */}
      {todayTestDrives.length > 0 && (
        <button
          onClick={() => navigate('/customers')}
          className="w-full flex items-center gap-3 bg-yellow-500/10 border border-yellow-500/30 rounded-xl px-4 py-3 hover:bg-yellow-500/15 transition-colors text-left"
        >
          <div className="w-8 h-8 rounded-lg bg-yellow-500/20 flex items-center justify-center shrink-0">
            <CalendarCheck size={16} className="text-yellow-400" />
          </div>
          <div>
            <p className="text-yellow-400 text-sm font-semibold">{todayTestDrives.length} Test Drive{todayTestDrives.length > 1 ? 's' : ''} Today</p>
            <p className="text-yellow-400/60 text-xs">scheduled for today · tap to view</p>
          </div>
        </button>
      )}

      {/* ── Stat Cards ───────────────────────────────────────── */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <StatCard
          title="Total Inventory"
          value={animatedInventory}
          subtitle={`${availableCars.length} available`}
          icon={Car}
          borderColor="border-l-gold-400"
          iconColor="text-gold-300"
        />
        <StatCard
          title="Total Revenue"
          value={animatedRevenue}
          subtitle={`${animatedSold} cars sold`}
          icon={DollarSign}
          borderColor="border-l-emerald-400"
          iconColor="text-emerald-400"
        />
        <StatCard
          title="Net Profit"
          value={animatedNetProfit}
          subtitle="After repairs & commission"
          icon={TrendingUp}
          borderColor="border-l-violet-400"
          iconColor="text-violet-400"
          trendUp={netProfit > 0}
        />
        <StatCard
          title="Total Repair Spend"
          value={formatRM(totalRepairCosts)}
          subtitle={`${repairs.filter((r) => r.status !== 'done').length} active jobs`}
          icon={Wrench}
          borderColor="border-l-orange-400"
          iconColor="text-orange-400"
        />
      </div>

      {/* ── Own Capital ──────────────────────────────────────── */}
      <div className="card-surface rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-obsidian-400/60
          bg-gradient-to-r from-obsidian-600/40 to-transparent">
          <div className="flex items-center gap-2.5">
            <div className="w-[3px] h-5 rounded-full bg-gold-gradient" />
            <div>
              <h3 className="text-white font-semibold text-base">Own Capital</h3>
              <p className="text-white/40 text-xs mt-0.5">Your money still tied up in stock — clears once disbursed</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <Wallet size={18} className="text-gold-400" />
            <span className="text-2xl font-bold text-gold-400">{animatedOwnCapital}</span>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-obsidian-400/40">
          {/* Unsold cars — full purchase price */}
          <div className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <p className="text-white/70 text-sm font-semibold">Unsold — Purchase Price</p>
                <p className="text-white/35 text-xs mt-0.5">{capitalUnsoldCars.length} car{capitalUnsoldCars.length !== 1 ? 's' : ''}</p>
              </div>
              <span className="text-white text-sm font-bold">{formatRM(capitalUnsoldTotal)}</span>
            </div>
            <div className="space-y-0.5 max-h-72 overflow-y-auto pr-1">
              {capitalUnsoldCars.length === 0 ? (
                <p className="text-white/30 text-xs py-3">No unsold stock</p>
              ) : capitalUnsoldCars.map(c => (
                <div key={c.id} className="flex justify-between items-center gap-3 py-1.5 text-xs border-b border-obsidian-400/20 last:border-0">
                  <span className="text-white/60 truncate">{c.year} {c.make} {c.model}{c.carPlate ? ` · ${c.carPlate}` : ''}</span>
                  <span className="text-white/80 font-medium shrink-0 tabular-nums">{formatRM(c.purchasePrice)}</span>
                </div>
              ))}
            </div>
          </div>
          {/* Sold but not yet disbursed — purchase price + net profit, since no money has landed yet */}
          <div className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <p className="text-white/70 text-sm font-semibold">Sold, Not Disbursed — Purchase + Profit</p>
                <p className="text-white/35 text-xs mt-0.5">{capitalPendingDisbursement.length} car{capitalPendingDisbursement.length !== 1 ? 's' : ''}</p>
              </div>
              <span className="text-white text-sm font-bold">{formatRM(capitalPendingTotal)}</span>
            </div>
            <div className="space-y-0.5 max-h-72 overflow-y-auto pr-1">
              {capitalPendingDisbursement.length === 0 ? (
                <p className="text-white/30 text-xs py-3">Nothing awaiting disbursement</p>
              ) : capitalPendingDisbursement.map(d => (
                <div key={d.car.id} className="flex justify-between items-center gap-3 py-1.5 text-xs border-b border-obsidian-400/20 last:border-0">
                  <span className="text-white/60 truncate">{d.car.year} {d.car.make} {d.car.model}{d.car.carPlate ? ` · ${d.car.carPlate}` : ''}</span>
                  <span className={`font-medium shrink-0 tabular-nums ${d.capitalAtStake >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatRM(d.capitalAtStake)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
        {/* Best-case ceiling: everything above, but at listed selling price instead of cost + profit */}
        <div className="flex items-center justify-between px-5 py-3.5 border-t border-obsidian-400/60 bg-obsidian-700/30">
          <div>
            <p className="text-white/70 text-sm font-semibold">Projected Total Funding</p>
            <p className="text-white/35 text-xs mt-0.5">If every car above sells at its current listed selling price</p>
          </div>
          <span className="text-gold-300 text-lg font-bold">{animatedProjectedFunding}</span>
        </div>
      </div>

      {/* ── Consignment Profit ──────────────────────────────── */}
      <div className="card-surface rounded-xl overflow-hidden">
        <div className="flex items-center justify-between px-5 py-4 border-b border-obsidian-400/60
          bg-gradient-to-r from-obsidian-600/40 to-transparent">
          <div className="flex items-center gap-2.5">
            <div className="w-[3px] h-5 rounded-full bg-gold-gradient" />
            <div>
              <h3 className="text-white font-semibold text-base">Consignment Profit</h3>
              <p className="text-white/40 text-xs mt-0.5">Your margin on dealer-owned cars — sold or pending delivery, not yet disbursed</p>
            </div>
          </div>
          <div className="flex items-center gap-2.5">
            <HeartHandshake size={18} className="text-gold-400" />
            <span className="text-2xl font-bold text-gold-400">{animatedConsignmentProfit}</span>
          </div>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-obsidian-400/40">
          {/* Sold consignment cars, not yet disbursed — confirmed margin */}
          <div className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <p className="text-white/70 text-sm font-semibold">Sold, Pending Disbursement</p>
                <p className="text-white/35 text-xs mt-0.5">{consignmentPendingDisbursement.length} car{consignmentPendingDisbursement.length !== 1 ? 's' : ''}</p>
              </div>
              <span className="text-white text-sm font-bold">{formatRM(consignmentPendingTotal)}</span>
            </div>
            <div className="space-y-0.5 max-h-72 overflow-y-auto pr-1">
              {consignmentPendingDisbursement.length === 0 ? (
                <p className="text-white/30 text-xs py-3">Nothing awaiting disbursement</p>
              ) : consignmentPendingDisbursement.map(d => (
                <div key={d.car.id} className="flex justify-between items-center gap-3 py-1.5 text-xs border-b border-obsidian-400/20 last:border-0">
                  <span className="text-white/60 truncate">{d.car.year} {d.car.make} {d.car.model}{d.car.carPlate ? ` · ${d.car.carPlate}` : ''}</span>
                  <span className={`font-medium shrink-0 tabular-nums ${d.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatRM(d.netProfit)}</span>
                </div>
              ))}
            </div>
          </div>
          {/* Consignment cars with a confirmed deal, awaiting physical delivery */}
          <div className="p-5">
            <div className="flex items-center justify-between mb-3">
              <div>
                <p className="text-white/70 text-sm font-semibold">Pending Delivery</p>
                <p className="text-white/35 text-xs mt-0.5">{consignmentPendingDelivery.length} car{consignmentPendingDelivery.length !== 1 ? 's' : ''}</p>
              </div>
              <span className="text-white text-sm font-bold">{formatRM(consignmentPendingDeliveryTotal)}</span>
            </div>
            <div className="space-y-0.5 max-h-72 overflow-y-auto pr-1">
              {consignmentPendingDelivery.length === 0 ? (
                <p className="text-white/30 text-xs py-3">Nothing pending delivery</p>
              ) : consignmentPendingDelivery.map(d => (
                <div key={d.car.id} className="flex justify-between items-center gap-3 py-1.5 text-xs border-b border-obsidian-400/20 last:border-0">
                  <span className="text-white/60 truncate">{d.car.year} {d.car.make} {d.car.model}{d.car.carPlate ? ` · ${d.car.carPlate}` : ''}</span>
                  <span className={`font-medium shrink-0 tabular-nums ${d.netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>{formatRM(d.netProfit)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* ── 7-day Sales Trend ───────────────────────────────────── */}
      <div className="glass-panel rounded-xl px-5 py-3 flex items-center gap-4 border border-gold-500/10">
        <div>
          <p className="text-[10px] font-bold uppercase tracking-[0.15em] text-white/40">7-day sales trend</p>
          <p className="text-white text-lg font-bold leading-tight mt-0.5">
            {last7DaysSales.reduce((a, b) => a + b, 0)} sold
          </p>
        </div>
        <div className="flex-1 flex justify-end">
          <Sparkline data={last7DaysSales} width={120} height={36} />
        </div>
      </div>

      {/* ── 15-day stock alert ─────────────────────────────────── */}
      {staleStock.length > 0 && (
        <div className="bg-orange-500/10 border border-orange-500/30 rounded-xl p-4">
          <div className="flex items-center gap-2 mb-3">
            <AlertTriangle size={16} className="text-orange-400" />
            <p className="text-orange-400 font-semibold text-sm">{staleStock.length} car{staleStock.length > 1 ? 's' : ''} with no leads for 15+ days</p>
          </div>
          <div className="space-y-1.5">
            {staleStock.map(c => {
              const days = Math.floor((Date.now() - new Date(c.dateAdded).getTime()) / 86400000);
              return (
                <div key={c.id} className="flex items-center justify-between">
                  <span className="text-white text-sm">{c.year} {c.make} {c.model}{c.variant ? ` ${c.variant}` : ''}</span>
                  <span className="text-orange-400 text-xs">{days} days in stock</span>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Two column section ───────────────────────────────── */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">

        {/* P&L Summary */}
        <div className="card-surface rounded-xl">
          <div className="px-5 py-4 border-b border-obsidian-400/60
            bg-gradient-to-r from-obsidian-600/40 to-transparent">
            <div className="flex items-center gap-2.5">
              <div className="w-[3px] h-5 rounded-full bg-gold-gradient" />
              <h3 className="text-white font-semibold text-base">P&L Summary</h3>
            </div>
            <p className="text-white/40 text-xs mt-0.5 ml-[19px]">Based on sold vehicles</p>
          </div>
          <div className="p-5 space-y-1">
            <PLRow label="Total Revenue (Sales)" value={totalRevenue} positive />
            {totalAddOns > 0 && <PLRow label="Insurance & add-ons" value={totalAddOns} positive />}
            <PLRow label="Total Purchase Costs" value={-totalCosts} />
            <PLRow label="Repair & Refurbishment" value={-soldRepairs} />
            <PLRow label="Misc costs" value={-soldMisc} />
            {totalDisbCharges > 0 && <PLRow label="Disbursement charges" value={-totalDisbCharges} />}
            <PLRow label="Commission Paid" value={-totalCommission} subtitle={`${soldCars.length} car${soldCars.length !== 1 ? 's' : ''}`} />
            {totalIntakeComm > 0 && <PLRow label="Intake Bonus" value={-totalIntakeComm} />}
            {totalSourceComm > 0 && <PLRow label="Source Commission" value={-totalSourceComm} />}
            {Math.abs(totalAdjust) >= 0.005 && <PLRow label="Dealer deals & staff sales" value={totalAdjust} positive={totalAdjust > 0} />}
            <div className="divider-gold my-3" />
            <div className="flex justify-between items-center pt-1">
              <span className="text-white font-bold text-sm">Net Profit</span>
              <span className={`text-xl font-bold ${netProfit >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                {formatRM(netProfit)}
              </span>
            </div>
          </div>
        </div>

        {/* Inventory Status */}
        <div className="card-surface rounded-xl">
          <div className="flex items-center justify-between px-5 py-4 border-b border-obsidian-400/60
            bg-gradient-to-r from-obsidian-600/40 to-transparent">
            <div className="flex items-center gap-2.5">
              <div className="w-[3px] h-5 rounded-full bg-gold-gradient" />
              <h3 className="text-white font-semibold text-base">Inventory Status</h3>
            </div>
            <button
              onClick={() => navigate('/inventory')}
              className="text-gold-400 text-xs flex items-center gap-1 hover:text-gold-300 transition-colors font-medium"
            >
              View all <ArrowRight size={13} />
            </button>
          </div>
          <div className="p-5 space-y-4">
            {(['available', 'reserved', 'delivered'] as const).map((status) => {
              const count = cars.filter((c) => c.status === status).length;
              const pct = cars.length > 0 ? (count / cars.length) * 100 : 0;
              const bar = status === 'available'
                ? 'from-emerald-700 to-emerald-400'
                : status === 'reserved'
                  ? 'from-purple-700 to-purple-400'
                  : 'from-gold-600 to-gold-300';
              const text = status === 'available'
                ? 'text-emerald-400'
                : status === 'reserved'
                  ? 'text-purple-400'
                  : 'text-gold-400';
              return (
                <div key={status}>
                  <div className="flex justify-between items-center mb-1.5">
                    <span className={`text-xs font-semibold uppercase tracking-wider ${text}`}>{status === 'delivered' ? 'Delivered' : status}</span>
                    <span className="text-white text-sm font-bold">{count}</span>
                  </div>
                  <div className="h-2.5 rounded-full bg-obsidian-700 overflow-hidden">
                    <div
                      className={`h-full rounded-full bg-gradient-to-r ${bar} bar-animated`}
                      style={{ '--bar-w': `${pct}%` } as React.CSSProperties}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* ── Workshop Overview ─────────────────────────────────── */}
      <div className="card-surface rounded-xl">
        <div className="flex items-center justify-between px-5 py-4 border-b border-obsidian-400/60
          bg-gradient-to-r from-obsidian-600/40 to-transparent">
          <div className="flex items-center gap-2.5">
            <div className="w-[3px] h-5 rounded-full bg-gold-gradient" />
            <h3 className="text-white font-semibold text-base">Workshop Overview</h3>
          </div>
          <button
            onClick={() => navigate('/workshop')}
            className="text-gold-400 text-xs flex items-center gap-1 hover:text-gold-300 transition-colors font-medium"
          >
            View all <ArrowRight size={13} />
          </button>
        </div>
        <div className="p-5 grid grid-cols-3 gap-4">
          {[
            { label: 'Total Repair Spend', value: formatRM(totalRepairCosts), color: 'text-orange-400', Icon: Wrench },
            { label: 'Active Jobs', value: repairs.filter(r => r.status !== 'done').length, color: 'text-yellow-400', Icon: Settings },
            { label: 'Completed Jobs', value: repairs.filter(r => r.status === 'done').length, color: 'text-emerald-400', Icon: CheckCircle2 },
          ].map(item => (
            <div key={item.label}
              className="bg-obsidian-700/60 rounded-xl p-4 border border-obsidian-400/50
                hover:border-gold-500/30 hover:bg-obsidian-600/60 transition-all duration-200 cursor-default">
              <div className={`inline-flex p-2 rounded-lg bg-obsidian-600/60 ${item.color} mb-3`}>
                <item.Icon size={15} />
              </div>
              <p className="text-white/40 text-[10px] uppercase tracking-widest font-semibold mb-1">{item.label}</p>
              <p className={`text-2xl font-bold ${item.color}`}>{item.value}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function PLRow({
  label,
  value,
  subtitle,
  positive,
}: {
  label: string;
  value: number;
  subtitle?: string;
  positive?: boolean;
}) {
  const isPositive = value >= 0 || positive;
  return (
    <div className="flex justify-between items-center py-2.5 border-b border-obsidian-400/30 last:border-0">
      <div>
        <span className="text-white/65 text-sm">{label}</span>
        {subtitle && <p className="text-white/35 text-xs mt-0.5">{subtitle}</p>}
      </div>
      <span className={`text-sm font-bold ${isPositive ? 'text-emerald-400' : 'text-red-400'}`}>
        {value < 0 ? `-${formatRM(Math.abs(value))}` : formatRM(value)}
      </span>
    </div>
  );
}

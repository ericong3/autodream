// "Introducer" on the deal: one line — pick a name (our salesperson or a registered agent), then the RM.
// Paid and booked like the spotter (see lib/introducer.ts). Agents must be registered in Data first.
import type { ExternalSalesman, User } from '../types';

export type IntroValue = { pick: string; amount: number };

export default function IntroducerRow({ value, onChange, salespeople, agents, rowCls, inputCls }: {
  value: IntroValue; onChange: (v: IntroValue) => void; salespeople: User[]; agents: ExternalSalesman[]; rowCls: string; inputCls: string;
}) {
  const byName = <T extends { name: string }>(xs: T[]) => [...xs].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <div className={rowCls}>
      <span className="text-gray-500 text-sm shrink-0">Introducer</span>
      <span className="flex items-center gap-2 min-w-0">
        <select aria-label="Introducer" value={value.pick} onChange={(e) => onChange({ pick: e.target.value, amount: e.target.value ? value.amount : 0 })}
          className="bg-black/40 border border-white/15 rounded-lg px-2 py-1.5 text-sm text-white max-w-[170px] outline-none focus:border-gold-400">
          <option value="">None</option>
          {salespeople.length > 0 && <optgroup label="Staff">{byName(salespeople).map((u) => <option key={u.id} value={'u:' + u.id}>{u.name}</option>)}</optgroup>}
          {agents.length > 0 && <optgroup label="Agents">{byName(agents).map((a) => <option key={a.id} value={'a:' + a.id}>{a.name}</option>)}</optgroup>}
        </select>
        {value.pick && <input type="number" min={0} placeholder="RM" aria-label="Introducer commission (RM)" value={value.amount || ''}
          onChange={(e) => onChange({ ...value, amount: Number(e.target.value) })} className={`${inputCls} !w-20`} />}
      </span>
    </div>
  );
}

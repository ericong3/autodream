// Small edit forms for one person on the Team page. Each saves only its own
// fields through updateUser, so the server's rules for staff records apply.
import { useState } from 'react';
import Modal from './Modal';
import { useStore } from '../store';
import { basicPayLabel } from '../utils/generatePayments';
import { hasStatutoryDeductions } from '../utils/payslip';
import type { User } from '../types';

export type StaffEdit = 'work' | 'pay' | 'contact' | 'bank';

const inputCls = (error?: string) =>
  `w-full bg-obsidian-700/60 border ${error ? 'border-red-500/50' : 'border-obsidian-400/60'} text-white placeholder-gray-600 rounded-lg px-3 py-2.5 text-sm focus:outline-none focus:border-gold-500 transition-colors`;

function Field({ label, children, error, wide }: { label: string; children: React.ReactNode; error?: string; wide?: boolean }) {
  return (
    <label className={`block ${wide ? 'col-span-2' : ''}`}>
      <span className="block text-gray-300 text-xs font-medium mb-1.5">{label}</span>
      {children}
      {error && <span className="block text-red-400 text-xs mt-1">{error}</span>}
    </label>
  );
}

const TITLES: Record<StaffEdit, string> = { work: 'Work', pay: 'Pay settings', contact: 'Contact', bank: 'Bank' };

export default function StaffEditDialog({ user, edit, onClose }: { user: User; edit: StaffEdit; onClose: () => void }) {
  const updateUser = useStore((s) => s.updateUser);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [f, setF] = useState({
    employeeId: user.employeeId ?? '',
    position: user.position ?? '',
    department: user.department ?? '',
    joiningDate: user.joiningDate ?? '',
    employmentType: user.employmentType ?? 'commission_only',
    basicSalary: user.basicSalary ?? 0,
    allowance: user.allowance ?? 0,
    salaryIncrement: user.salaryIncrement ?? 0,
    temporaryBoost: user.temporaryBoost ?? 0,
    temporaryBoostUntil: user.temporaryBoostUntil ?? '',
    deductions: hasStatutoryDeductions(user),
    phone: user.phone ?? '',
    email: user.email ?? '',
    bankName: user.bankName ?? '',
    bankAccountNumber: user.bankAccountNumber ?? '',
    bankAccountHolder: user.bankAccountHolder ?? '',
  });
  const set = (patch: Partial<typeof f>) => setF((prev) => ({ ...prev, ...patch }));
  const num = (v: string) => (v === '' ? 0 : Math.max(0, Number(v)));

  const patchFor = (): Partial<User> | null => {
    const e: Record<string, string> = {};
    if (edit === 'pay' && f.employmentType === 'full_time' && f.temporaryBoost > 0 && !f.temporaryBoostUntil) e.temporaryBoostUntil = 'Set an end month';
    if (edit === 'contact' && f.email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email.trim())) e.email = 'Check the email';
    setErrors(e);
    if (Object.keys(e).length) return null;
    if (edit === 'work') return {
      employeeId: f.employeeId.trim() || undefined, position: f.position.trim() || undefined,
      department: f.department.trim() || undefined, joiningDate: f.joiningDate || undefined,
    };
    if (edit === 'pay') {
      const full = f.employmentType === 'full_time';
      return {
        employmentType: f.employmentType,
        basicSalary: full ? f.basicSalary : 0,
        allowance: full ? f.allowance : 0,
        salaryIncrement: full ? f.salaryIncrement : 0,
        temporaryBoost: full ? f.temporaryBoost : 0,
        temporaryBoostUntil: full ? (f.temporaryBoostUntil || undefined) : undefined,
        // Only sent when changed, so the default stays for people never switched.
        ...(full && f.deductions !== hasStatutoryDeductions(user) ? { statutoryDeductions: f.deductions } : {}),
      };
    }
    if (edit === 'contact') return { phone: f.phone.trim(), email: f.email.trim() };
    return { bankName: f.bankName.trim(), bankAccountNumber: f.bankAccountNumber.replace(/\s+/g, ''), bankAccountHolder: f.bankAccountHolder.trim() };
  };

  const save = async () => {
    const patch = patchFor();
    if (!patch || saving) return;
    setSaving(true);
    setError('');
    try {
      await updateUser(user.id, patch);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save. Try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={`${user.name} · ${TITLES[edit]}`}
      footer={
        <div className="flex gap-3">
          <button type="button" onClick={onClose} className="flex-1 px-4 py-2.5 btn-ghost rounded-lg text-sm">Cancel</button>
          <button type="button" onClick={() => void save()} disabled={saving} className="flex-1 px-4 py-2.5 btn-gold rounded-lg text-sm font-medium">{saving ? 'Saving…' : 'Save'}</button>
        </div>
      }
    >
      <div className="space-y-4">
        {edit === 'work' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Staff ID"><input className={inputCls()} value={f.employeeId} placeholder="ADU-0007" autoFocus onChange={(e) => set({ employeeId: e.target.value })} /></Field>
            <Field label="Position"><input className={inputCls()} value={f.position} placeholder="Sales Advisor" onChange={(e) => set({ position: e.target.value })} /></Field>
            <Field label="Department"><input className={inputCls()} value={f.department} placeholder="Sales" onChange={(e) => set({ department: e.target.value })} /></Field>
            <Field label="Joined"><input type="date" className={inputCls()} value={f.joiningDate} onChange={(e) => set({ joiningDate: e.target.value })} /></Field>
          </div>
        )}
        {edit === 'pay' && (
          <>
            <div>
              <span className="block text-gray-300 text-xs font-medium mb-1.5">Type</span>
              <div className="flex gap-2" role="group" aria-label="Type">
                {(['commission_only', 'full_time'] as const).map((et) => (
                  <button key={et} type="button" aria-pressed={f.employmentType === et} onClick={() => set({ employmentType: et })}
                    className={`flex-1 min-h-[44px] rounded-lg text-sm font-medium border transition-colors ${f.employmentType === et ? 'bg-gold-500/20 border-gold-500/50 text-gold-300' : 'bg-obsidian-700/60 border-obsidian-400/60 text-gray-400 hover:text-gray-200'}`}>
                    {et === 'full_time' ? 'Full-time' : user.role === 'salesperson' ? 'Commission only' : 'No fixed pay'}
                  </button>
                ))}
              </div>
            </div>
            {f.employmentType === 'full_time' && (
              <div className="grid grid-cols-2 gap-3">
                <Field label={`${basicPayLabel(user.role)} (RM/mo)`}><input type="number" inputMode="decimal" min={0} className={inputCls()} value={f.basicSalary} onChange={(e) => set({ basicSalary: num(e.target.value) })} /></Field>
                <Field label="Allowance (RM/mo)"><input type="number" inputMode="decimal" min={0} className={inputCls()} value={f.allowance} onChange={(e) => set({ allowance: num(e.target.value) })} /></Field>
                <Field label="Increment (RM/mo)"><input type="number" inputMode="decimal" min={0} className={inputCls()} value={f.salaryIncrement} onChange={(e) => set({ salaryIncrement: num(e.target.value) })} /></Field>
                <Field label="Temporary boost (RM/mo)"><input type="number" inputMode="decimal" min={0} className={inputCls()} value={f.temporaryBoost} onChange={(e) => set({ temporaryBoost: num(e.target.value) })} /></Field>
                {f.temporaryBoost > 0 && (
                  <Field label="Boost until" error={errors.temporaryBoostUntil} wide>
                    <input type="month" className={inputCls(errors.temporaryBoostUntil)} value={f.temporaryBoostUntil} onChange={(e) => set({ temporaryBoostUntil: e.target.value })} />
                  </Field>
                )}
              </div>
            )}
            {f.employmentType === 'full_time' && (
              <div>
                <span className="block text-gray-300 text-xs font-medium mb-1.5">EPF · SOCSO · EIS · PCB</span>
                <div className="flex gap-2" role="group" aria-label="EPF · SOCSO · EIS · PCB">
                  {([true, false] as const).map((on) => (
                    <button key={String(on)} type="button" aria-pressed={f.deductions === on} onClick={() => set({ deductions: on })}
                      className={`flex-1 min-h-[44px] rounded-lg text-sm font-medium border transition-colors ${f.deductions === on ? 'bg-gold-500/20 border-gold-500/50 text-gold-300' : 'bg-obsidian-700/60 border-obsidian-400/60 text-gray-400 hover:text-gray-200'}`}>
                      {on ? 'On' : 'Off'}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <p className="text-gray-500 text-xs">Locked months keep their saved pay.</p>
          </>
        )}
        {edit === 'contact' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Phone" wide><input type="tel" inputMode="tel" className={inputCls()} value={f.phone} onChange={(e) => set({ phone: e.target.value })} /></Field>
            <Field label="Email" error={errors.email} wide><input type="email" className={inputCls(errors.email)} value={f.email} onChange={(e) => set({ email: e.target.value })} /></Field>
          </div>
        )}
        {edit === 'bank' && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Bank" wide><input className={inputCls()} value={f.bankName} placeholder="Maybank" onChange={(e) => set({ bankName: e.target.value })} /></Field>
            <Field label="Account no." wide><input inputMode="numeric" className={inputCls()} value={f.bankAccountNumber} onChange={(e) => set({ bankAccountNumber: e.target.value })} /></Field>
            <Field label="Name on account" wide><input className={inputCls()} value={f.bankAccountHolder} onChange={(e) => set({ bankAccountHolder: e.target.value })} /></Field>
          </div>
        )}
        {error && <p role="alert" className="text-red-400 text-sm">{error}</p>}
      </div>
    </Modal>
  );
}

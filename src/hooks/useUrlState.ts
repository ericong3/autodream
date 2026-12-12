import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

// One value kept in the page's web address (…/#/payroll?month=2026-04), so a
// refresh or a shared link opens the same tab, month or person.
// The default is left out of the address to keep it short.
export function useUrlState<T extends string>(key: string, fallback: T, valid: (v: string) => boolean = () => true): [T, (v: T) => void] {
  const location = useLocation();
  const navigate = useNavigate();
  const raw = new URLSearchParams(location.search).get(key);
  const value = (raw !== null && valid(raw) ? raw : fallback) as T;
  const set = useCallback((v: T) => {
    // Read the address as it is now, so two changes in a row both stay.
    const hash = window.location.hash.replace(/^#/, '');
    const at = hash.indexOf('?');
    const path = at >= 0 ? hash.slice(0, at) : hash || location.pathname;
    const params = new URLSearchParams(at >= 0 ? hash.slice(at + 1) : '');
    if (v === fallback || v === '') params.delete(key); else params.set(key, v);
    const search = params.toString();
    navigate({ pathname: path, search: search ? `?${search}` : '' }, { replace: true });
  }, [key, fallback, navigate, location.pathname]);
  return [value, set];
}

export const isMonth = (v: string) => /^20\d{2}-(0[1-9]|1[0-2])$/.test(v);
export const oneOf = (list: readonly string[]) => (v: string) => list.includes(v);

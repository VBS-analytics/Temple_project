// Month picker that always opens below and highlights months that already have bank data.
import { useEffect, useMemo, useRef, useState } from 'react';

import type { MonthSummary } from '../../../types/financialEntry';
import { buildMonthOptions } from './shared';

type Props = {
  id: string;
  value: string; // "MM-YYYY"
  onChange: (month: string) => void;
  available: MonthSummary[];
  /** Text for months with data, e.g. "Uploaded" (Upload tab) or the filled count (Data Entry tab). */
  variant: 'upload' | 'entry';
};

const sortKey = (m: string) => `${m.slice(3)}${m.slice(0, 2)}`; // "08-2026" → "202608"

const MonthPicker = ({ id, value, onChange, available, variant }: Props) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef<HTMLInputElement>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const byMonth = useMemo(() => new Map(available.map((m) => [m.month, m])), [available]);

  const months = useMemo(() => {
    const all = new Set([...buildMonthOptions(), ...available.map((m) => m.month), value]);
    return [...all].sort((a, b) => sortKey(b).localeCompare(sortKey(a)));
  }, [available, value]);

  // Search accepts "08-2026", "082026", "8 2026", "2026" …
  const matches = (m: string) => {
    const q = query.replace(/[^0-9]/g, '');
    if (!q) return true;
    const [mm, yyyy] = m.split('-');
    return `${mm}${yyyy}`.includes(q) || `${Number(mm)}${yyyy}`.includes(q) || `${yyyy}${mm}`.includes(q);
  };
  const withData = months.filter((m) => byMonth.has(m) && matches(m));
  const withoutData = months.filter((m) => !byMonth.has(m) && matches(m));

  useEffect(() => {
    if (!open) return undefined;
    const close = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    // Bring the selected month into view and focus the search box.
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
    searchRef.current?.focus();
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const pick = (m: string) => {
    setOpen(false);
    setQuery('');
    if (m !== value) onChange(m);
  };

  const selected = byMonth.get(value);

  const badge = (m: MonthSummary) =>
    variant === 'entry' ? `${m.filled}/${m.rows} filled` : `Uploaded · ${m.rows} rows`;

  const renderItem = (m: string) => {
    const info = byMonth.get(m);
    const isSelected = m === value;
    const complete = info && info.filled >= info.rows;
    return (
      <li key={m} role="option" aria-selected={isSelected}>
        <button
          type="button"
          onClick={() => pick(m)}
          className={`flex w-full items-center justify-between gap-3 px-3 py-1.5 text-left text-sm transition ${
            isSelected
              ? 'bg-blue-800 text-white'
              : info
                ? 'font-semibold text-emerald-900 hover:bg-emerald-50'
                : 'text-slate-500 hover:bg-slate-50'
          }`}
        >
          <span className="flex items-center gap-2">
            {info && (
              <span
                className={`h-2 w-2 rounded-full ${isSelected ? 'bg-white' : complete ? 'bg-emerald-500' : 'bg-orange-500'}`}
                aria-hidden="true"
              />
            )}
            {m}
          </span>
          {info && (
            <span
              className={`rounded-full px-2 py-0.5 text-[0.65rem] font-semibold ${
                isSelected ? 'bg-white/20 text-white' : complete ? 'bg-emerald-100 text-emerald-800' : 'bg-orange-100 text-orange-800'
              }`}
            >
              {badge(info)}
            </span>
          )}
        </button>
      </li>
    );
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`flex min-w-[11rem] items-center justify-between gap-2 rounded-lg border px-3 py-2 text-sm outline-none transition focus:ring-2 focus:ring-orange-100 ${
          selected ? 'border-emerald-400 bg-emerald-50 text-emerald-900' : 'border-slate-300 bg-white text-slate-700'
        }`}
      >
        <span className="font-semibold">{value}</span>
        {selected && (
          <span className="text-[0.65rem] font-semibold text-emerald-700">
            {variant === 'entry' ? `${selected.filled}/${selected.rows}` : 'Uploaded'}
          </span>
        )}
        <svg className={`h-4 w-4 transition ${open ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z" />
        </svg>
      </button>

      {open && (
        <div className="absolute left-0 top-full z-30 mt-1 w-64 overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
        <div className="border-b border-slate-100 p-1.5">
          <input
            ref={searchRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                const first = [...withData, ...withoutData][0];
                if (first) pick(first);
              }
            }}
            placeholder="Search month, e.g. 08-2026"
            className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
          />
        </div>
        <ul ref={listRef} role="listbox" className="max-h-72 overflow-y-auto py-1">
          {withData.length === 0 && withoutData.length === 0 && (
            <li className="px-3 py-2 text-xs text-slate-400">No matching month</li>
          )}
          {withData.length > 0 && withoutData.length > 0 && (
            <>
              <li className="px-3 pb-1 pt-1.5 text-[0.65rem] font-bold uppercase tracking-wide text-emerald-700">
                Months with bank data
              </li>
              {withData.map(renderItem)}
              <li className="mx-3 my-1 border-t border-slate-200" aria-hidden="true" />
              <li className="px-3 pb-1 pt-1 text-[0.65rem] font-bold uppercase tracking-wide text-slate-400">
                Other months
              </li>
            </>
          )}
          {withData.length > 0 && withoutData.length === 0 && withData.map(renderItem)}
          {withoutData.map(renderItem)}
        </ul>
        </div>
      )}
    </div>
  );
};

export default MonthPicker;

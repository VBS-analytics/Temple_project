// Searchable dropdown used across Financial Data Entry.
// The list is rendered in a portal so the table's scroll box never cuts it off.
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { createPortal } from 'react-dom';

export type SearchOption = {
  value: string;
  label: string;
  /** Extra text shown in grey and also searched (e.g. the donor name next to a phone number). */
  hint?: string;
  /** Shown in red, e.g. "paid via main donor 98…". */
  warning?: string;
};

type Props = {
  value: string;
  options: SearchOption[];
  onChange: (value: string) => void;
  placeholder?: string;
  searchPlaceholder?: string;
  disabled?: boolean;
  ariaLabel?: string;
  /** Show a "— Clear —" choice at the top (default true). */
  clearable?: boolean;
  size?: 'xs' | 'sm';
};

const PANEL_MAX_HEIGHT = 280;

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim();

const SearchSelect = ({
  value,
  options,
  onChange,
  placeholder = '—',
  searchPlaceholder = 'Search…',
  disabled = false,
  ariaLabel,
  clearable = true,
  size = 'xs',
}: Props) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const [position, setPosition] = useState<{ top: number; left: number; width: number; above: boolean }>({
    top: 0,
    left: 0,
    width: 0,
    above: false,
  });
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const selected = options.find((o) => o.value === value);

  const filtered = useMemo(() => {
    const words = normalize(query).split(' ').filter(Boolean);
    const list = words.length
      ? options.filter((o) => {
          const haystack = normalize(`${o.label} ${o.hint ?? ''}`);
          return words.every((w) => haystack.includes(w));
        })
      : options;
    return clearable && !words.length ? [{ value: '', label: '— Clear —' } as SearchOption, ...list] : list;
  }, [options, query, clearable]);

  const place = () => {
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    const spaceBelow = window.innerHeight - rect.bottom;
    // Open below; flip above only when there is clearly not enough room below.
    const above = spaceBelow < 220 && rect.top > spaceBelow;
    setPosition({
      top: above ? rect.top - 4 : rect.bottom + 4,
      left: rect.left,
      width: Math.max(rect.width, 220),
      above,
    });
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (event: MouseEvent) => {
      const target = event.target as Node;
      if (panelRef.current?.contains(target) || buttonRef.current?.contains(target)) return;
      setOpen(false);
    };
    const onScroll = (event: Event) => {
      if (panelRef.current && panelRef.current.contains(event.target as Node)) return;
      place();
    };
    document.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', place);
    searchRef.current?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', place);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const index = filtered.findIndex((o) => o.value === value && o.value !== '');
    setActive(index >= 0 ? index : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, query]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const close = (focusButton = true) => {
    setOpen(false);
    setQuery('');
    if (focusButton) buttonRef.current?.focus();
  };

  const choose = (option: SearchOption) => {
    if (option.value !== value) onChange(option.value);
    close();
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((i) => Math.min(i + 1, filtered.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const option = filtered[active];
      if (option) choose(option);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      close(false);
    }
  };

  const textSize = size === 'xs' ? 'text-xs' : 'text-sm';

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(event) => {
          if (!open && (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ')) {
            event.preventDefault();
            setOpen(true);
          }
        }}
        className={`flex w-full min-w-0 items-center justify-between gap-1 rounded-md border px-1.5 py-1 text-left ${textSize} outline-none transition focus:border-orange-400 focus:ring-2 focus:ring-orange-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400 ${
          open ? 'border-orange-400 ring-2 ring-orange-100' : 'border-slate-300'
        } ${disabled ? '' : 'bg-white text-slate-800'}`}
        title={selected ? `${selected.label}${selected.hint ? ` · ${selected.hint}` : ''}` : undefined}
      >
        <span className={`truncate ${selected ? '' : 'text-slate-400'}`}>{selected ? selected.label : placeholder}</span>
        <svg className="h-3.5 w-3.5 flex-shrink-0 text-slate-500" viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
          <path d="M5.23 7.21a.75.75 0 011.06.02L10 11.06l3.71-3.83a.75.75 0 111.08 1.04l-4.25 4.39a.75.75 0 01-1.08 0L5.21 8.27a.75.75 0 01.02-1.06z" />
        </svg>
      </button>

      {open &&
        createPortal(
          <div
            ref={panelRef}
            onKeyDown={onKeyDown}
            style={{
              position: 'fixed',
              left: position.left,
              width: position.width,
              ...(position.above
                ? { bottom: window.innerHeight - position.top }
                : { top: position.top }),
              zIndex: 60,
            }}
            className={`flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-xl ${textSize} ${
              position.above ? 'flex-col-reverse' : ''
            }`}
          >
            <div className="border-b border-slate-100 p-1.5">
              <input
                ref={searchRef}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={searchPlaceholder}
                className="w-full rounded-md border border-slate-300 px-2 py-1 text-xs outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100"
              />
            </div>
            <ul ref={listRef} role="listbox" className="overflow-y-auto py-1" style={{ maxHeight: PANEL_MAX_HEIGHT }}>
              {filtered.length === 0 && <li className="px-3 py-2 text-slate-400">No matches</li>}
              {filtered.map((option, index) => {
                const isSelected = option.value === value && option.value !== '';
                return (
                  <li
                    key={`${option.value}-${index}`}
                    data-index={index}
                    role="option"
                    aria-selected={isSelected}
                    onMouseEnter={() => setActive(index)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(option)}
                    className={`cursor-pointer px-2.5 py-1.5 ${
                      index === active ? 'bg-orange-50' : ''
                    } ${isSelected ? 'font-semibold text-blue-800' : option.value === '' ? 'text-slate-400' : 'text-slate-800'}`}
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="break-words">{option.label}</span>
                      {isSelected && <span aria-hidden="true">✓</span>}
                    </div>
                    {option.hint && <div className="text-[0.7rem] text-slate-500">{option.hint}</div>}
                    {option.warning && <div className="text-[0.7rem] text-rose-600">{option.warning}</div>}
                  </li>
                );
              })}
            </ul>
          </div>,
          document.body,
        )}
    </>
  );
};

export default SearchSelect;

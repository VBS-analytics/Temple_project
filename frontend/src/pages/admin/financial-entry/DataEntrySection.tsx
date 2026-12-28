// Data Entry tab: pick a month, assign each bank row, press one combined Save.
import { useCallback, useEffect, useMemo, useState } from 'react';

import api from '../../../lib/api';
import type {
  DataEntryMonth,
  DataEntryRow,
  DonorOption,
  DuplicateMatch,
  MonthSummary,
  SaveResult,
} from '../../../types/financialEntry';
import MonthPicker from './MonthPicker';
import SearchSelect from './SearchSelect';
import type { SearchOption } from './SearchSelect';
import { apiErrorMessage, formatAmount, formatDate } from './shared';

type Props = {
  readOnly: boolean;
  month: string;
  onMonthChange: (month: string) => void;
  onDirtyChange?: (dirty: boolean) => void;
  availableMonths: MonthSummary[];
  onSaved?: () => void;
};

type RowValues = {
  expense_category: string;
  donor_id: number | null;
  other_income_details: string;
  other_income_note: string;
};

type Popup =
  | { kind: 'saved'; result: SaveResult }
  | { kind: 'error'; message: string };

const valuesOf = (row: DataEntryRow): RowValues => ({
  expense_category: row.expense_category,
  donor_id: row.donor_id,
  other_income_details: row.other_income_details,
  other_income_note: row.other_income_note,
});

const sameValues = (a: RowValues, b: RowValues) =>
  a.expense_category === b.expense_category &&
  a.donor_id === b.donor_id &&
  a.other_income_details === b.other_income_details &&
  (a.other_income_details ? a.other_income_note === b.other_income_note : true);

// "Donor No" on this page is the donor's phone number. A donor can be picked by phone or by name.
const combinedNote = (d: DonorOption) =>
  d.paid_via ? `Paid via main donor ${d.paid_via}` : d.combined_parents ? `Combined: covers ${d.combined_parents}` : '';

/** Keep a saved value selectable even if it is no longer in the master list. */
const withCurrent = (options: SearchOption[], value: string, label: string): SearchOption[] =>
  value && !options.some((o) => o.value === value) ? [{ value, label }, ...options] : options;

const categoryOptions = (names: string[]): SearchOption[] => names.map((n) => ({ value: n, label: n }));

const inputClass =
  'w-full min-w-0 rounded-md border border-slate-300 bg-white px-1.5 py-1 text-xs text-slate-800 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-400';

const DataEntrySection = ({ readOnly, month, onMonthChange, onDirtyChange, availableMonths, onSaved }: Props) => {
  const [data, setData] = useState<DataEntryMonth | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [edits, setEdits] = useState<Record<number, RowValues>>({});
  const [duplicates, setDuplicates] = useState<Record<number, DuplicateMatch | null>>({});
  const [rowErrors, setRowErrors] = useState<Record<string, string>>({});
  const [showOnly, setShowOnly] = useState<'all' | 'empty'>('all');
  const [saving, setSaving] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);

  const donorsById = useMemo(() => {
    const map = new Map<number, DonorOption>();
    data?.donors.forEach((d) => map.set(d.id, d));
    return map;
  }, [data]);

  // Names shared by more than one donor are shown as "Name (phone)" so each choice is unique.
  const duplicateNames = useMemo(() => {
    const counts = new Map<string, number>();
    data?.donors.forEach((d) => {
      const key = d.name.trim().toLowerCase();
      counts.set(key, (counts.get(key) ?? 0) + 1);
    });
    return new Set([...counts].filter(([, n]) => n > 1).map(([key]) => key));
  }, [data]);

  const nameValue = useCallback(
    (d: DonorOption) => (duplicateNames.has(d.name.trim().toLowerCase()) ? `${d.name} (${d.phone_number})` : d.name),
    [duplicateNames],
  );

  // Dropdown lists: one sorted by phone number (name as hint), one sorted by name (phone as hint).
  const phoneOptions = useMemo<SearchOption[]>(
    () =>
      [...(data?.donors ?? [])]
        .sort((a, b) => a.phone_number.localeCompare(b.phone_number))
        .map((d) => ({
          value: String(d.id),
          label: d.phone_number,
          hint: [d.name, d.paid_via ? '' : combinedNote(d)].filter(Boolean).join(' · '),
          warning: d.paid_via ? combinedNote(d) : undefined,
        })),
    [data],
  );
  const nameOptions = useMemo<SearchOption[]>(
    () =>
      [...(data?.donors ?? [])]
        .sort((a, b) => nameValue(a).localeCompare(nameValue(b)))
        .map((d) => ({
          value: String(d.id),
          label: nameValue(d),
          hint: [d.phone_number, d.paid_via ? '' : combinedNote(d)].filter(Boolean).join(' · '),
          warning: d.paid_via ? combinedNote(d) : undefined,
        })),
    [data, nameValue],
  );
  const expenseOptions = useMemo(() => categoryOptions(data?.expense_categories ?? []), [data]);
  const incomeOptions = useMemo(() => categoryOptions(data?.income_categories ?? []), [data]);

  const resetEdits = () => {
    setEdits({});
    setDuplicates({});
    setRowErrors({});
  };

  const load = useCallback(async (m: string) => {
    setLoading(true);
    setLoadError('');
    try {
      const response = await api.get<DataEntryMonth>('financial-entry/entries/', { params: { month: m } });
      setData(response.data);
    } catch (error) {
      setData(null);
      setLoadError(apiErrorMessage(error, 'Could not load the rows for this month.'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    resetEdits();
    void load(month);
  }, [month, load]);

  const changedIds = useMemo(() => {
    if (!data) return [] as number[];
    return data.rows
      .filter((row) => edits[row.id] && !sameValues(edits[row.id], valuesOf(row)))
      .map((row) => row.id);
  }, [data, edits]);
  const dirty = changedIds.length > 0;

  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  useEffect(() => {
    if (!dirty) return undefined;
    const handler = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [dirty]);

  const current = (row: DataEntryRow): RowValues => edits[row.id] ?? valuesOf(row);

  const update = (row: DataEntryRow, patch: Partial<RowValues>) => {
    setEdits((prev) => ({ ...prev, [row.id]: { ...current(row), ...patch } }));
    setRowErrors((prev) => {
      if (!(String(row.id) in prev)) return prev;
      const next = { ...prev };
      delete next[String(row.id)];
      return next;
    });
  };

  const checkDuplicate = async (row: DataEntryRow, donorId: number | null) => {
    if (!donorId || donorId === row.donor_id) {
      setDuplicates((prev) => ({ ...prev, [row.id]: null }));
      return;
    }
    try {
      const response = await api.get<{ match: DuplicateMatch | null }>('financial-entry/entries/duplicate-check/', {
        params: { entry_id: row.id, donor_id: donorId },
      });
      setDuplicates((prev) => ({ ...prev, [row.id]: response.data.match }));
    } catch {
      setDuplicates((prev) => ({ ...prev, [row.id]: null }));
    }
  };

  const onDonorSelect = (row: DataEntryRow, value: string) => {
    const donorId = value ? Number(value) : null;
    if (donorId) {
      update(row, { donor_id: donorId, other_income_details: '', other_income_note: '' });
    } else {
      update(row, { donor_id: null });
    }
    void checkDuplicate(row, donorId);
  };

  const counts = useMemo(() => {
    const rows = data?.rows ?? [];
    const filled = rows.filter((r) => {
      const v = edits[r.id] ?? valuesOf(r);
      return Boolean(v.expense_category || v.donor_id || v.other_income_details);
    }).length;
    return { total: rows.length, filled, empty: rows.length - filled };
  }, [data, edits]);

  const visibleRows = useMemo(() => {
    const rows = data?.rows ?? [];
    if (showOnly === 'all') return rows;
    return rows.filter((r) => {
      const v = edits[r.id] ?? valuesOf(r);
      return !(v.expense_category || v.donor_id || v.other_income_details) || changedIds.includes(r.id);
    });
  }, [data, edits, showOnly, changedIds]);

  const handleMonthChange = (value: string) => {
    if (dirty && !window.confirm('You have unsaved changes. Leave this month without saving?')) return;
    onMonthChange(value);
  };

  const handleSave = async () => {
    if (!data || !dirty || saving || readOnly) return;
    setSaving(true);
    try {
      const rows = changedIds.map((id) => ({ id, ...edits[id] }));
      const response = await api.post<SaveResult>('financial-entry/entries/save/', { month: data.month, rows });
      setData({ ...data, rows: response.data.rows });
      resetEdits();
      setPopup({ kind: 'saved', result: response.data });
      onSaved?.();
    } catch (error) {
      const errs = (error as { response?: { data?: { errors?: Record<string, string> } } })?.response?.data?.errors;
      if (errs && Object.keys(errs).length) setRowErrors(errs);
      setPopup({ kind: 'error', message: apiErrorMessage(error, 'Save failed. Please try again.') });
    } finally {
      setSaving(false);
    }
  };

  const renderStatus = (row: DataEntryRow, changed: boolean) => {
    if (changed) return <span className="font-semibold text-orange-700">Unsaved</span>;
    if (row.link_status === 'missing') {
      return (
        <span className="font-semibold text-rose-700" title="The linked record was deleted elsewhere. Save the row again.">
          Not linked
        </span>
      );
    }
    if (row.link_status === 'saved') {
      if (row.payment_link_type === 'linked') {
        return <span className="text-emerald-700" title="Linked to the donor's own entry">Saved · linked</span>;
      }
      return <span className="text-emerald-700">Saved</span>;
    }
    return <span className="text-slate-400">—</span>;
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
          <div className="flex flex-wrap items-end gap-4">
            <div className="flex flex-col gap-1">
              <label htmlFor="fde-entry-month" className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Month (mm-yyyy)
              </label>
              <MonthPicker
                id="fde-entry-month"
                value={month}
                onChange={handleMonthChange}
                available={availableMonths}
                variant="entry"
              />
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-600">Show</span>
              <div className="flex gap-1">
                {(['all', 'empty'] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => setShowOnly(value)}
                    className={`rounded-lg px-3 py-2 text-xs font-semibold ${
                      showOnly === value ? 'bg-blue-800 text-white' : 'border border-slate-300 bg-white text-slate-700'
                    }`}
                  >
                    {value === 'all' ? 'All' : 'Not filled'}
                  </button>
                ))}
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-full border border-slate-200 bg-slate-50 px-3 py-1 text-slate-700">Rows {counts.total}</span>
            <span className="rounded-full border border-emerald-200 bg-emerald-50 px-3 py-1 text-emerald-800">Filled {counts.filled}</span>
            <span className="rounded-full border border-rose-200 bg-rose-50 px-3 py-1 text-rose-800">Not filled {counts.empty}</span>
            <span className="rounded-full border border-orange-200 bg-orange-50 px-3 py-1 text-orange-800">Unsaved {changedIds.length}</span>
            <button
              type="button"
              onClick={() => void handleSave()}
              disabled={!dirty || saving || readOnly}
              title={readOnly ? 'Read-only admins cannot save' : undefined}
              className="ml-2 rounded-lg bg-orange-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {saving ? 'Saving…' : `Save (${changedIds.length})`}
            </button>
          </div>
        </div>
        {data?.upload && (
          <p className="mt-3 text-xs text-slate-500">
            Statement: {data.upload.file_name} · uploaded by {data.upload.uploaded_by_name || '—'}
          </p>
        )}
      </section>

      {loadError && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">{loadError}</div>
      )}
      {loading && <p className="text-sm text-slate-500">Loading…</p>}
      {!loading && data && data.rows.length === 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
          The bank statement for {month} has not been uploaded yet. Upload it in the Upload Statement tab.
        </div>
      )}

      {!loading && data && data.rows.length > 0 && (
        <section className="overflow-hidden rounded-2xl border border-amber-200 bg-white shadow-sm">
          {/* Fits the screen width on laptops/desktops; scrolls sideways only on small screens. */}
          <div className="max-h-[calc(100vh-14rem)] overflow-auto">
            <table className="w-full min-w-[60rem] table-fixed text-xs lg:min-w-0">
              <colgroup>
                <col className="w-[3%]" />
                <col className="w-[7%]" />
                <col className="w-[17%]" />
                <col className="w-[7%]" />
                <col className="w-[7%]" />
                <col className="w-[8%]" />
                <col className="w-[11%]" />
                <col className="w-[11%]" />
                <col className="w-[12%]" />
                <col className="w-[11%]" />
                <col className="w-[6%]" />
              </colgroup>
              <thead className="sticky top-0 z-10 bg-slate-100 shadow-[0_1px_0_0_#fcd34d]">
                <tr className="text-left text-[0.65rem] font-semibold uppercase leading-tight tracking-wide text-slate-600">
                  <th className="px-1.5 py-2">S No.</th>
                  <th className="px-1.5 py-2">Txn Date / Cheque</th>
                  <th className="px-1.5 py-2">Transaction Remarks</th>
                  <th className="px-1.5 py-2 text-right">Withdrawal</th>
                  <th className="px-1.5 py-2 text-right">Deposit</th>
                  <th className="px-1.5 py-2 text-right">Balance</th>
                  <th className="px-1.5 py-2">Expense Category</th>
                  <th className="px-1.5 py-2">Donor Ph No</th>
                  <th className="px-1.5 py-2">Donor Name</th>
                  <th className="px-1.5 py-2">Other Income Details</th>
                  <th className="px-1.5 py-2">Status</th>
                </tr>
              </thead>
              <tbody>
                {visibleRows.map((row) => {
                  const values = current(row);
                  const changed = changedIds.includes(row.id);
                  const error = rowErrors[String(row.id)];
                  const donor = values.donor_id ? donorsById.get(values.donor_id) : undefined;
                  const duplicate = duplicates[row.id];
                  const isDeposit = row.kind === 'deposit';
                  const isWithdrawal = row.kind === 'withdrawal';
                  const locked = readOnly;
                  return (
                    <tr
                      key={row.id}
                      className={`border-b border-slate-100 align-top ${error ? 'bg-rose-50' : changed ? 'bg-orange-50' : 'hover:bg-slate-50'}`}
                    >
                      <td className="px-1.5 py-2 font-medium text-slate-800">{row.s_no}</td>
                      <td className="px-1.5 py-2 text-slate-700">
                        <div className="whitespace-nowrap">{formatDate(row.transaction_date)}</div>
                        {row.cheque_number && <div className="truncate text-slate-500" title={row.cheque_number}>Chq {row.cheque_number}</div>}
                      </td>
                      <td className="px-1.5 py-2 text-slate-700">
                        <p className="line-clamp-3 break-all leading-snug" title={row.transaction_remarks}>
                          {row.transaction_remarks}
                        </p>
                      </td>
                      <td className="px-1.5 py-2 text-right font-medium text-rose-700">{formatAmount(row.withdrawal_amount)}</td>
                      <td className="px-1.5 py-2 text-right font-medium text-emerald-700">{formatAmount(row.deposit_amount)}</td>
                      <td className="px-1.5 py-2 text-right text-slate-600">{formatAmount(row.balance)}</td>
                      <td className="px-1.5 py-2">
                        {isWithdrawal ? (
                          <SearchSelect
                            value={values.expense_category}
                            disabled={locked}
                            options={withCurrent(expenseOptions, values.expense_category, values.expense_category)}
                            onChange={(v) => update(row, { expense_category: v })}
                            searchPlaceholder="Search category…"
                            ariaLabel={`Expense category for S No ${row.s_no}`}
                          />
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-1.5 py-2">
                        {isDeposit ? (
                          <>
                            <SearchSelect
                              value={values.donor_id ? String(values.donor_id) : ''}
                              disabled={locked || Boolean(values.other_income_details)}
                              options={withCurrent(phoneOptions, values.donor_id ? String(values.donor_id) : '', row.donor_phone)}
                              onChange={(v) => onDonorSelect(row, v)}
                              searchPlaceholder="Search phone or name…"
                              ariaLabel={`Donor phone number for S No ${row.s_no}`}
                            />
                            {donor?.paid_via && donor.id !== row.donor_id && (
                              <p className="mt-1 text-rose-700">Paid via main donor {donor.paid_via}. Select {donor.paid_via}.</p>
                            )}
                            {donor?.combined_parents && (
                              <p className="mt-1 text-blue-800">Combined: covers {donor.combined_parents}</p>
                            )}
                            {!changed && !donor?.combined_parents && row.combined_parent_note && (
                              <p className="mt-1 text-blue-800">{row.combined_parent_note}</p>
                            )}
                            {changed && duplicate && (
                              <p className="mt-1 text-amber-700">
                                Donor already entered ₹{formatAmount(duplicate.amount)} on {formatDate(duplicate.payment_date)}
                                {duplicate.transaction_reference ? ` (ref ${duplicate.transaction_reference})` : ''}. It will be
                                linked, not duplicated.
                              </p>
                            )}
                          </>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-1.5 py-2">
                        {isDeposit ? (
                          <SearchSelect
                            value={values.donor_id ? String(values.donor_id) : ''}
                            disabled={locked || Boolean(values.other_income_details)}
                            options={withCurrent(nameOptions, values.donor_id ? String(values.donor_id) : '', row.donor_name)}
                            onChange={(v) => onDonorSelect(row, v)}
                            searchPlaceholder="Search name or phone…"
                            ariaLabel={`Donor name for S No ${row.s_no}`}
                          />
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-1.5 py-2">
                        {isDeposit ? (
                          <div className="space-y-1">
                            <SearchSelect
                              value={values.other_income_details}
                              disabled={locked || Boolean(values.donor_id)}
                              options={withCurrent(incomeOptions, values.other_income_details, values.other_income_details)}
                              onChange={(v) => update(row, { other_income_details: v, ...(v ? {} : { other_income_note: '' }) })}
                              searchPlaceholder="Search income category…"
                              ariaLabel={`Other income for S No ${row.s_no}`}
                            />
                            {values.other_income_details && (
                              <input
                                value={values.other_income_note}
                                maxLength={255}
                                disabled={locked}
                                placeholder="Note (optional)"
                                onChange={(e) => update(row, { other_income_note: e.target.value })}
                                className={inputClass}
                              />
                            )}
                          </div>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="px-1.5 py-2">
                        {renderStatus(row, changed)}
                        {error && <p className="mt-1 text-rose-700">{error}</p>}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {popup && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            {popup.kind === 'saved' ? (
              <>
                <h3 className="text-lg font-semibold text-emerald-700">Saved</h3>
                <p className="mt-2 text-sm text-slate-700">{popup.result.rows_saved} row(s) saved.</p>
                {popup.result.donors_updated.length > 0 && (
                  <div className="mt-3">
                    <p className="text-sm font-semibold text-slate-800">Payment statements updated</p>
                    <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto text-sm text-slate-700">
                      {popup.result.donors_updated.map((d) => (
                        <li key={`${d.s_no}-${d.donor_id}`}>
                          {d.donor_phone} · {d.donor_name} — ₹{formatAmount(d.amount)} on {formatDate(d.date)}
                          {d.link_type === 'linked' ? ' (linked to donor’s own entry)' : ''}
                          {d.combined_parent_note ? ` · ${d.combined_parent_note}` : ''}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                <p className="mt-3 text-sm text-slate-700">
                  Expense Tracker: {popup.result.expense_records} expense and {popup.result.income_records} income row(s).
                  {popup.result.records_removed ? ` ${popup.result.records_removed} old record(s) removed.` : ''}
                </p>
              </>
            ) : (
              <>
                <h3 className="text-lg font-semibold text-rose-700">Not saved</h3>
                <p className="mt-2 text-sm text-slate-700">{popup.message}</p>
              </>
            )}
            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setPopup(null)}
                className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DataEntrySection;

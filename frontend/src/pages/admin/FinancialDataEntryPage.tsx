// Financial Data Entry: upload the monthly bank statement, then assign each row.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import api from '../../lib/api';
import type { MonthSummary } from '../../types/financialEntry';

import { isReadOnlyAdmin, useAuthStore } from '../../store/auth';
import DataEntrySection from './financial-entry/DataEntrySection';
import UploadStatementSection from './financial-entry/UploadStatementSection';
import { buildMonthOptions } from './financial-entry/shared';

type Tab = 'upload' | 'entry';

const monthFromUrl = (): string | null => {
  const value = new URLSearchParams(window.location.search).get('month');
  return value && /^(0[1-9]|1[0-2])-\d{4}$/.test(value) ? value : null;
};

const FinancialDataEntryPage = () => {
  const user = useAuthStore((state) => state.user);
  const readOnly = isReadOnlyAdmin(user);
  const defaultMonth = useMemo(() => {
    const options = buildMonthOptions();
    return options[1] ?? options[0];
  }, []);
  // ?month=08-2026 (e.g. from the Expense Tracker "Edit in Data Entry" link) opens the Data Entry tab.
  const urlMonth = useMemo(monthFromUrl, []);
  const [tab, setTab] = useState<Tab>(urlMonth ? 'entry' : 'upload');
  const [entryMonth, setEntryMonth] = useState(urlMonth ?? defaultMonth);
  const [dirty, setDirty] = useState(false);
  const [availableMonths, setAvailableMonths] = useState<MonthSummary[]>([]);
  // Until the admin picks a month, Data Entry opens on the latest month that has bank data.
  const monthChosen = useRef(Boolean(urlMonth));

  const loadMonths = useCallback(async () => {
    try {
      const response = await api.get<MonthSummary[]>('financial-entry/entries/months/');
      const list = Array.isArray(response.data) ? response.data : [];
      setAvailableMonths(list);
      if (!monthChosen.current && list.length) setEntryMonth(list[0].month);
    } catch {
      setAvailableMonths([]);
    }
  }, []);

  useEffect(() => {
    void loadMonths();
  }, [loadMonths]);

  const chooseEntryMonth = (month: string) => {
    monthChosen.current = true;
    setEntryMonth(month);
  };

  const switchTab = (value: Tab) => {
    if (value === tab) return;
    if (dirty && !window.confirm('You have unsaved changes. Leave Data Entry without saving?')) return;
    setDirty(false);
    setTab(value);
  };

  const tabClass = (value: Tab) =>
    `rounded-lg px-4 py-2 text-sm font-semibold transition ${
      tab === value
        ? 'bg-blue-800 text-white shadow-sm'
        : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
    }`;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-amber-200 bg-white p-4 shadow-sm sm:p-5">
        <h1 className="text-2xl font-semibold text-slate-900">Financial Data Entry</h1>
        <p className="mt-1 text-sm text-slate-600">
          Upload the monthly bank statement, then assign each transaction to a donor, an expense or other income.
        </p>
        <div className="mt-4 flex gap-2">
          <button type="button" className={tabClass('upload')} onClick={() => switchTab('upload')}>
            Upload Statement
          </button>
          <button type="button" className={tabClass('entry')} onClick={() => switchTab('entry')}>
            Data Entry
          </button>
        </div>
      </section>

      {tab === 'upload' ? (
        <UploadStatementSection
          readOnly={readOnly}
          onGoToDataEntry={(month) => {
            chooseEntryMonth(month);
            setTab('entry');
          }}
          availableMonths={availableMonths}
          onUploaded={() => void loadMonths()}
        />
      ) : (
        <DataEntrySection
          readOnly={readOnly}
          month={entryMonth}
          onMonthChange={chooseEntryMonth}
          onDirtyChange={setDirty}
          availableMonths={availableMonths}
          onSaved={() => void loadMonths()}
        />
      )}
    </div>
  );
};

export default FinancialDataEntryPage;

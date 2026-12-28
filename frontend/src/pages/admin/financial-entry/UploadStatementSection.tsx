// Upload Statement tab: pick a month (mm-yyyy) + the bank file, Submit, see the upload log.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { FormEvent } from 'react';

import api from '../../../lib/api';
import type { MonthSummary, UploadLog } from '../../../types/financialEntry';
import MonthPicker from './MonthPicker';
import { apiErrorMessage, buildMonthOptions } from './shared';

type Props = {
  readOnly: boolean;
  onGoToDataEntry: (month: string) => void;
  availableMonths: MonthSummary[];
  onUploaded?: () => void;
};

type Popup =
  | { kind: 'success'; log: UploadLog }
  | { kind: 'error'; message: string };

const formatDateTime = (value: string) => {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
};

const statusStyle: Record<string, string> = {
  saved: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  rejected: 'border-rose-200 bg-rose-50 text-rose-800',
  replaced: 'border-slate-200 bg-slate-100 text-slate-600',
};

const statusLabel: Record<string, string> = {
  saved: 'Saved',
  rejected: 'Rejected',
  replaced: 'Replaced',
};

const errorMessage = (error: unknown) =>
  apiErrorMessage(error, 'Upload failed. Please check your connection and try again.');

const UploadStatementSection = ({ readOnly, onGoToDataEntry, availableMonths, onUploaded }: Props) => {
  const monthOptions = useMemo(buildMonthOptions, []);
  // Default: previous month (statements are uploaded after the month ends).
  const [month, setMonth] = useState(monthOptions[1] ?? monthOptions[0]);
  const [file, setFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [popup, setPopup] = useState<Popup | null>(null);
  const [logs, setLogs] = useState<UploadLog[]>([]);
  const [logsLoading, setLogsLoading] = useState(true);
  const [logsError, setLogsError] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    setLogsError('');
    try {
      const response = await api.get<UploadLog[]>('financial-entry/uploads/');
      setLogs(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      setLogsError(errorMessage(error));
    } finally {
      setLogsLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    if (!file || submitting || readOnly) return;
    const form = new FormData();
    form.append('month', month);
    form.append('file', file);
    setSubmitting(true);
    try {
      const response = await api.post<UploadLog>('financial-entry/uploads/', form);
      setPopup({ kind: 'success', log: response.data });
      setFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (error) {
      setPopup({ kind: 'error', message: errorMessage(error) });
    } finally {
      setSubmitting(false);
      void loadLogs();
      onUploaded?.();
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
        <h2 className="text-lg font-semibold text-slate-900">Upload Bank Statement</h2>
        <p className="mt-1 text-sm text-slate-600">
          Select the month and upload the bank&apos;s transaction history file (.xls / .xlsx). Only the rows of the
          selected month are saved.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 flex flex-col gap-4 md:flex-row md:items-end">
          <div className="flex flex-col gap-1">
            <label htmlFor="fde-month" className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Month (mm-yyyy)
            </label>
            <MonthPicker id="fde-month" value={month} onChange={setMonth} available={availableMonths} variant="upload" />
          </div>

          <div className="flex flex-1 flex-col gap-1">
            <label htmlFor="fde-file" className="text-xs font-semibold uppercase tracking-wide text-slate-600">
              Bank statement file
            </label>
            <input
              id="fde-file"
              ref={fileInputRef}
              type="file"
              accept=".xls,.xlsx"
              onChange={(e) => setFile(e.target.files?.[0] ?? null)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm text-slate-700 file:mr-3 file:rounded-md file:border-0 file:bg-blue-50 file:px-3 file:py-1 file:text-sm file:font-medium file:text-blue-800"
            />
          </div>

          <button
            type="submit"
            disabled={!file || submitting || readOnly}
            title={readOnly ? 'Read-only admins cannot upload' : undefined}
            className="rounded-lg bg-orange-600 px-5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-orange-700 disabled:cursor-not-allowed disabled:opacity-50"
          >
            {submitting ? 'Uploading…' : 'Submit'}
          </button>
        </form>
        {readOnly && (
          <p className="mt-3 text-xs text-slate-500">You have view-only access. Upload is disabled.</p>
        )}
      </section>

      <section className="rounded-2xl border border-amber-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-slate-900">Upload Log</h2>
          <button
            type="button"
            onClick={() => void loadLogs()}
            className="rounded-lg border border-blue-300 bg-blue-50 px-3 py-1.5 text-xs font-medium text-blue-800 transition hover:bg-blue-100"
          >
            Refresh
          </button>
        </div>

        {logsError && (
          <div className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700">{logsError}</div>
        )}
        {logsLoading && !logs.length ? (
          <p className="mt-4 text-sm text-slate-500">Loading…</p>
        ) : !logs.length && !logsError ? (
          <p className="mt-4 rounded-xl border border-slate-200 bg-slate-50 p-4 text-sm text-slate-600">
            No statements uploaded yet.
          </p>
        ) : (
          <div className="mt-4 overflow-x-auto rounded-xl border border-amber-200">
            <table className="w-full min-w-[56rem] divide-y divide-amber-200 text-sm">
              <thead className="bg-slate-50">
                <tr>
                  {['Month', 'File name', 'Uploaded by', 'Uploaded on', 'Rows saved', 'Status'].map((h) => (
                    <th
                      key={h}
                      className={`px-4 py-3 text-xs font-semibold uppercase tracking-wide text-slate-600 ${
                        h === 'Rows saved' ? 'text-right' : 'text-left'
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((log) => (
                  <tr key={log.id} className="align-top">
                    <td className="px-4 py-3 font-medium text-slate-800">{log.month ?? '—'}</td>
                    <td className="px-4 py-3 text-slate-700">
                      <div className="break-all">{log.file_name}</div>
                      {log.account && <div className="text-xs text-slate-500">A/c {log.account}</div>}
                    </td>
                    <td className="px-4 py-3 text-slate-700">{log.uploaded_by_name || '—'}</td>
                    <td className="px-4 py-3 whitespace-nowrap text-slate-700">{formatDateTime(log.uploaded_at)}</td>
                    <td className="px-4 py-3 text-right text-slate-700">
                      {log.status === 'rejected' ? '—' : log.rows_saved}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-block rounded-full border px-2 py-0.5 text-xs font-semibold ${
                          statusStyle[log.status] ?? statusStyle.replaced
                        }`}
                      >
                        {statusLabel[log.status] ?? log.status}
                      </span>
                      {log.message && <div className="mt-1 max-w-sm text-xs text-slate-500">{log.message}</div>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {popup && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            {popup.kind === 'success' ? (
              <>
                <h3 className="text-lg font-semibold text-emerald-700">File uploaded and data saved</h3>
                <dl className="mt-4 space-y-2 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Month</dt>
                    <dd className="font-medium text-slate-900">{popup.log.month}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Rows saved</dt>
                    <dd className="font-medium text-slate-900">{popup.log.rows_saved}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-slate-600">Rows from other months skipped</dt>
                    <dd className="font-medium text-slate-900">{popup.log.rows_skipped}</dd>
                  </div>
                </dl>
                {popup.log.message && <p className="mt-3 text-xs text-slate-500">{popup.log.message}</p>}
                <div className="mt-6 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPopup(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Close
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const m = popup.log.month ?? month;
                      setPopup(null);
                      onGoToDataEntry(m);
                    }}
                    className="rounded-lg bg-orange-600 px-4 py-2 text-sm font-semibold text-white hover:bg-orange-700"
                  >
                    Go to Data Entry
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 className="text-lg font-semibold text-rose-700">Upload rejected</h3>
                <p className="mt-3 text-sm text-slate-700">{popup.message}</p>
                <div className="mt-6 flex justify-end">
                  <button
                    type="button"
                    onClick={() => setPopup(null)}
                    className="rounded-lg border border-slate-300 px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    Close
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};

export default UploadStatementSection;

// Expense Tracker helpers for records created by Financial Data Entry (read-only there).
import { Link } from 'react-router-dom';

export type DataEntrySource = {
  type: 'data_entry';
  entry_id: number;
  month: string; // "MM-YYYY"
  s_no: number;
} | null;

export const DataEntrySourceLabel = ({ source }: { source: DataEntrySource | undefined }) =>
  source ? (
    <span
      style={{ display: 'inline-block', marginTop: 2, padding: '1px 6px', borderRadius: 999, background: '#EFF6FF', border: '1px solid #BFDBFE', color: '#1E40AF', fontSize: 10, fontWeight: 700 }}
      title={`Created from the bank statement of ${source.month}`}
    >
      Data Entry · S No {source.s_no}
    </span>
  ) : null;

export const EditInDataEntryLink = ({ source }: { source: NonNullable<DataEntrySource> }) => (
  <Link
    to={`/admin/financial-data-entry?month=${encodeURIComponent(source.month)}`}
    style={{ padding: '5px 10px', borderRadius: 7, border: '1px solid #BFDBFE', background: '#EFF6FF', color: '#1E40AF', fontSize: 11, fontWeight: 700, textDecoration: 'none', whiteSpace: 'nowrap' }}
  >
    Edit in Data Entry
  </Link>
);

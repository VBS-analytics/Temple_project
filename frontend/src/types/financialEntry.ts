// Financial Data Entry (bank statement upload + monthly data entry).

export type UploadStatus = 'saved' | 'rejected' | 'replaced';

export type UploadLog = {
  id: number;
  month: string | null; // "MM-YYYY"
  file_name: string;
  account: string; // masked, e.g. "XXXX 1234"
  period_from: string | null;
  period_to: string | null;
  rows_in_file: number;
  rows_saved: number;
  rows_skipped: number;
  status: UploadStatus;
  message: string;
  uploaded_by_name: string;
  uploaded_at: string;
};

export type EntryKind = 'deposit' | 'withdrawal' | 'none';

export type DataEntryRow = {
  id: number;
  s_no: number;
  transaction_date: string; // YYYY-MM-DD
  cheque_number: string;
  transaction_remarks: string;
  withdrawal_amount: string;
  deposit_amount: string;
  balance: string | null;
  kind: EntryKind;
  expense_category: string;
  donor_id: number | null;
  donor_number: number | null;
  donor_phone: string;
  donor_name: string;
  other_income_details: string;
  other_income_note: string;
  combined_parent_note: string;
  payment_record_id: number | null;
  payment_link_type: '' | 'created' | 'linked';
  expense_record_id: number | null;
  income_record_id: number | null;
  link_status: 'empty' | 'saved' | 'missing';
  updated_by_name: string;
  updated_at: string;
};

export type DonorOption = {
  id: number;
  donor_number: number | null;
  phone_number: string;
  name: string;
  is_active: boolean;
  combined_parents: string; // parent phone numbers when this is a main donor
  paid_via: string; // main donor phone number when this donor is an active parent
  paid_via_id: number | null;
};

export type DataEntryMonth = {
  month: string;
  upload: UploadLog | null;
  rows: DataEntryRow[];
  donors: DonorOption[];
  expense_categories: string[];
  income_categories: string[];
};

export type SaveResult = {
  rows_saved: number;
  donors_updated: {
    s_no: number;
    donor_id: number;
    donor_number: number | null;
    donor_phone: string;
    donor_name: string;
    amount: string;
    date: string;
    link_type: 'created' | 'linked';
    combined_parent_note: string;
  }[];
  expense_records: number;
  income_records: number;
  records_removed: number;
  rows: DataEntryRow[];
};

export type DuplicateMatch = {
  id: number;
  amount: string;
  payment_date: string | null;
  transaction_reference: string;
  mode: string;
};

export type MonthSummary = {
  month: string; // "MM-YYYY"
  rows: number;
  filled: number;
};

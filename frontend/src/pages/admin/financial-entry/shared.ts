// Small helpers shared by the Financial Data Entry tabs.

const pad = (n: number) => String(n).padStart(2, '0');

/** Last 24 months, newest first, as "MM-YYYY". */
export const buildMonthOptions = (): string[] => {
  const now = new Date();
  const options: string[] = [];
  for (let i = 0; i < 24; i += 1) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    options.push(`${pad(d.getMonth() + 1)}-${d.getFullYear()}`);
  }
  return options;
};

export const apiErrorMessage = (error: unknown, fallback = 'Something went wrong. Please try again.'): string => {
  const data = (error as { response?: { data?: unknown } })?.response?.data;
  if (data && typeof data === 'object' && 'detail' in data) {
    return String((data as { detail: unknown }).detail);
  }
  return fallback;
};

export const formatAmount = (value: string | number | null | undefined): string => {
  const n = Number(value ?? 0);
  if (!n) return '';
  return n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

/** "2026-08-05" → "05/08/2026" */
export const formatDate = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const [y, m, d] = iso.split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso;
};

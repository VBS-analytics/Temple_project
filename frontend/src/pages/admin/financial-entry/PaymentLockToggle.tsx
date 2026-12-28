// "Lock Payment Page: Yes / No" for one donor (Donor Details page). Yes = donor can't add payments.
import { useState } from 'react';

import api from '../../../lib/api';
import { apiErrorMessage } from './shared';

type Props = {
  donorId: number;
  locked: boolean;
  disabled?: boolean;
  onChanged: (donorId: number, locked: boolean) => void;
};

const PaymentLockToggle = ({ donorId, locked, disabled = false, onChanged }: Props) => {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const change = async (next: boolean) => {
    if (disabled || saving || next === locked) return;
    setSaving(true);
    setError('');
    onChanged(donorId, next);
    try {
      await api.put(`financial-entry/payment-lock/${donorId}/`, { locked: next });
    } catch (err) {
      onChanged(donorId, locked);
      setError(apiErrorMessage(err, 'Unable to update Lock Payment Page'));
    } finally {
      setSaving(false);
    }
  };

  const name = `payment-page-lock-${donorId}`;
  return (
    <div className="inline-flex flex-wrap items-center gap-2">
      <span className="font-semibold text-slate-700">Lock Payment Page</span>
      <label className="inline-flex items-center gap-1.5 text-slate-700">
        <input
          type="radio"
          name={name}
          checked={locked}
          onChange={() => void change(true)}
          disabled={disabled || saving}
          className="h-3.5 w-3.5 text-rose-600 focus:ring-rose-500"
        />
        <span className={locked ? 'font-semibold text-rose-700' : 'text-slate-500'}>Yes</span>
      </label>
      <label className="inline-flex items-center gap-1.5 text-slate-700">
        <input
          type="radio"
          name={name}
          checked={!locked}
          onChange={() => void change(false)}
          disabled={disabled || saving}
          className="h-3.5 w-3.5 text-slate-600 focus:ring-slate-500"
        />
        <span className={!locked ? 'font-semibold text-slate-700' : 'text-slate-500'}>No</span>
      </label>
      {saving && <span className="text-[10px] font-medium text-slate-500">Saving...</span>}
      {error && <span className="text-[11px] text-red-600">{error}</span>}
    </div>
  );
};

export default PaymentLockToggle;

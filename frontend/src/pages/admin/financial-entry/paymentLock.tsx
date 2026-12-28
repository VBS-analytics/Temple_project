// Lock Payment Page (donor side): read the donor's own lock flag and show the "disabled" card.
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import api from '../../../lib/api';
import { isAdmin, useAuthStore } from '../../../store/auth';

/** True when the logged-in donor's payment page is locked. Always false for admins. */
export const usePaymentPageLocked = (): boolean => {
  const user = useAuthStore((state) => state.user);
  const [locked, setLocked] = useState(false);
  const isDonor = Boolean(user && !isAdmin(user.role));

  useEffect(() => {
    if (!isDonor) {
      setLocked(false);
      return undefined;
    }
    let active = true;
    api
      .get<{ locked?: boolean }>('financial-entry/payment-lock/')
      .then((response) => {
        if (active) setLocked(Boolean(response.data?.locked));
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isDonor, user?.id]);

  return locked;
};

type CardProps = {
  /** Formatted due, e.g. "₹ 200.00". Null while loading or if it couldn't be loaded. */
  dueAmount: string | null;
  /** Inside another card (Combine Payment page): no outer border/padding. */
  compact?: boolean;
};

/** Shown instead of the payment entry form when the admin has locked the donor's Payment Page. */
export const PaymentLockedCard = ({ dueAmount, compact = false }: CardProps) => (
  <section
    role="status"
    className={
      compact
        ? 'rounded-lg border border-amber-300 bg-amber-50 p-4'
        : 'rounded-xl border border-amber-300 bg-amber-50 p-4 sm:p-6'
    }
  >
    <h2 className="flex items-center gap-2 text-lg font-bold text-amber-900 sm:text-xl">
      <svg className="h-5 w-5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z" />
      </svg>
      Payment Page disabled
    </h2>

    <div className="mt-4 rounded-lg border border-amber-200 bg-white px-4 py-3">
      <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Your current payment due</p>
      <p className="mt-1 text-2xl font-bold text-orange-600">{dueAmount ?? '—'}</p>
    </div>

    <p className="mt-4 text-sm leading-relaxed text-amber-900">
      Your Payment Page is currently disabled. Please contact the Temple Group Admin for your payment status or to
      get access to your Payment Page.
    </p>

    <Link
      to="/payments/statement"
      className="mt-4 inline-flex items-center rounded-lg border border-indigo-300 bg-white px-4 py-2 text-sm font-semibold text-indigo-700 transition hover:bg-indigo-50"
    >
      View Payment Statement
    </Link>
  </section>
);

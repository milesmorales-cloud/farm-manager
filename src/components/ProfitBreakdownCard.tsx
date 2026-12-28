import { useLiveQuery } from 'dexie-react-hooks';
import { Glass } from 'glisse';
import { ChevronDown } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import type { Activity, Category, DebtPayment, Expense, Sale } from '../lib/db';
import { db } from '../lib/db';
import { formatCurrencyAmount } from '../lib/farmActions';
import { calculateProfitSummary, type ProfitPeriod } from '../lib/profitMetrics';

interface ProfitBreakdownCardProps {
  userId: string;
  currency: string;
  sales: Sale[];
  debtPayments: DebtPayment[];
  expenses: Expense[];
  activities: Activity[];
  categories: Category[];
}

const PERIODS: { value: ProfitPeriod; label: string }[] = [
  { value: 'month', label: 'This Month' },
  { value: '30d', label: '30 Days' },
  { value: 'all', label: 'All Time' },
];

function formatNet(amount: number, currency: string): string {
  return amount < 0
    ? `-${formatCurrencyAmount(Math.abs(amount), currency)}`
    : formatCurrencyAmount(amount, currency);
}

const netTone = (amount: number): string => (amount >= 0 ? 'text-emerald-200' : 'text-rose-200');

export function ProfitBreakdownCard({
  userId,
  currency,
  sales,
  debtPayments,
  expenses,
  activities,
  categories,
}: ProfitBreakdownCardProps) {
  const [open, setOpen] = useState(false);
  const [period, setPeriod] = useState<ProfitPeriod>('month');
  const panelId = useId();

  const losses = useLiveQuery(
    () =>
      db.losses
        .where('user_id')
        .equals(userId)
        .filter((loss) => loss.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const summary = useMemo(
    () =>
      calculateProfitSummary({
        sales,
        debtPayments,
        expenses,
        losses,
        activities,
        categories,
        period,
        now: new Date(),
      }),
    [sales, debtPayments, expenses, losses, activities, categories, period],
  );

  const top = summary.rows.find((row) => row.netCash > 0);
  const isEmpty = summary.rows.length === 0;

  return (
    <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex min-h-11 w-full cursor-pointer items-center justify-between gap-2.5 rounded-2xl text-left focus-visible:outline-2 focus-visible:outline-emerald-300"
      >
        <h2 className="text-lg font-extrabold tracking-tight text-white">Activity Profit Breakdown</h2>
        <span className="flex min-w-0 items-center gap-2">
          <span
            className={`max-w-40 truncate rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-xs font-bold ${netTone(top ? top.netCash : summary.netCash)}`}
          >
            {top ? `Top: ${top.activityName}` : formatNet(summary.netCash, currency)}
          </span>
          <ChevronDown
            className={`h-5 w-5 shrink-0 text-slate-200 transition-transform ${open ? 'rotate-180' : ''}`}
            aria-hidden="true"
          />
        </span>
      </button>

      {open && (
        <div id={panelId} className="mt-3 flex flex-col gap-3">
          <div role="group" aria-label="Profit period" className="grid grid-cols-3 gap-2">
            {PERIODS.map((option) => (
              <button
                key={option.value}
                type="button"
                aria-pressed={period === option.value}
                onClick={() => setPeriod(option.value)}
                className={`min-h-11 cursor-pointer rounded-2xl border px-2 text-xs font-extrabold transition-colors ${
                  period === option.value
                    ? 'border-emerald-300/60 bg-emerald-500/25 text-emerald-100'
                    : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-2xl border border-white/15 bg-white/[0.06] p-3">
            <div>
              <p className="text-[11px] font-bold tracking-wide text-slate-300 uppercase">Cash In</p>
              <p className="text-sm font-extrabold text-emerald-200">
                {formatCurrencyAmount(summary.cashIn, currency)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold tracking-wide text-slate-300 uppercase">Expenses</p>
              <p className="text-sm font-extrabold text-rose-200">
                {formatCurrencyAmount(summary.expensesTotal, currency)}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-bold tracking-wide text-slate-300 uppercase">Net Cash</p>
              <p className={`text-sm font-extrabold ${netTone(summary.netCash)}`}>
                {formatNet(summary.netCash, currency)}
              </p>
            </div>
            {summary.lossesTotal > 0 && (
              <p className="col-span-3 text-xs text-slate-300/80">
                Non-cash Losses: {formatCurrencyAmount(summary.lossesTotal, currency)}
              </p>
            )}
          </div>

          {isEmpty ? (
            <p className="rounded-2xl border border-dashed border-white/20 p-4 text-center text-sm text-slate-300">
              No transactions in this period yet.
            </p>
          ) : (
            <ul className="flex flex-col gap-2">
              {summary.rows.map((row) => {
                const total = row.cashIn + row.expenses;
                const inPct = total > 0 ? (row.cashIn / total) * 100 : 0;
                return (
                  <li
                    key={row.activityId ?? 'general'}
                    className="rounded-2xl border border-white/15 bg-white/[0.06] p-3"
                  >
                    <div className="flex items-baseline justify-between gap-2">
                      <p className="truncate text-sm font-extrabold text-white">{row.activityName}</p>
                      <p className="shrink-0 text-xs text-slate-300">{row.categoryName}</p>
                    </div>
                    <div className="mt-2 grid grid-cols-3 gap-2 text-xs">
                      <p className="text-slate-300">
                        In{' '}
                        <span className="block font-bold text-emerald-200">
                          {formatCurrencyAmount(row.cashIn, currency)}
                        </span>
                      </p>
                      <p className="text-slate-300">
                        Out{' '}
                        <span className="block font-bold text-rose-200">
                          {formatCurrencyAmount(row.expenses, currency)}
                        </span>
                      </p>
                      <p className="text-slate-300">
                        Net{' '}
                        <span className={`block font-bold ${netTone(row.netCash)}`}>
                          {formatNet(row.netCash, currency)}
                        </span>
                      </p>
                    </div>
                    <div
                      className="mt-2 flex h-1.5 w-full overflow-hidden rounded-full bg-white/10"
                      role="img"
                      aria-label={`Cash in ${Math.round(inPct)} percent, expenses ${total > 0 ? 100 - Math.round(inPct) : 0} percent`}
                    >
                      <div className="h-full bg-emerald-400" style={{ width: `${inPct}%` }} />
                      <div className="h-full bg-rose-400" style={{ width: `${total > 0 ? 100 - inPct : 0}%` }} />
                    </div>
                    {row.losses > 0 && (
                      <p className="mt-1.5 text-[11px] text-slate-300/80">
                        Non-cash loss: {formatCurrencyAmount(row.losses, currency)}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </Glass>
  );
}

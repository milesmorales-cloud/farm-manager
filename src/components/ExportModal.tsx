import { Capacitor } from '@capacitor/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { Glass } from 'glisse';
import { Calendar, Check, Download, FileText, Loader2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useBackOverlay } from '../hooks/useBackstack';
import { db } from '../lib/db';
import { DEFAULT_CURRENCY, formatCurrencyAmount } from '../lib/farmActions';
import {
  buildFarmReportData,
  downloadFarmReportPdf,
  getLocalDateIso,
} from '../lib/pdfExport';

type DatePreset = 'today' | 'week' | 'month' | 'year' | 'custom';

const PRESET_OPTIONS: ReadonlyArray<{ id: DatePreset; label: string }> = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'This Week' },
  { id: 'month', label: 'This Month' },
  { id: 'year', label: 'This Year' },
  { id: 'custom', label: 'Custom Range' },
];

function computePresetRange(preset: Exclude<DatePreset, 'custom'>): {
  startDate: string;
  endDate: string;
} {
  const now = new Date();
  const endDate = getLocalDateIso(now);

  if (preset === 'today') {
    return { startDate: endDate, endDate };
  }

  if (preset === 'week') {
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const daysSinceMonday = (start.getDay() + 6) % 7;
    start.setDate(start.getDate() - daysSinceMonday);
    return { startDate: getLocalDateIso(start), endDate };
  }

  if (preset === 'month') {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    return { startDate: getLocalDateIso(start), endDate };
  }

  const yearStart = new Date(now.getFullYear(), 0, 1);
  return { startDate: getLocalDateIso(yearStart), endDate };
}

export interface ExportModalProps {
  open: boolean;
  onClose: () => void;
  userId: string;
}

export function ExportModal(props: ExportModalProps) {
  if (!props.open) {
    return null;
  }
  return <ExportModalContent {...props} />;
}

function ExportModalContent({ onClose, userId }: ExportModalProps) {
  const initialRange = useMemo(() => computePresetRange('month'), []);
  const isNative = Capacitor.isNativePlatform();
  const safeTop = isNative ? 'max(env(safe-area-inset-top, 0px), 2.5rem)' : undefined;
  const [preset, setPreset] = useState<DatePreset>('month');
  const [startDate, setStartDate] = useState(initialRange.startDate);
  const [endDate, setEndDate] = useState(initialRange.endDate);
  const [categoryId, setCategoryId] = useState<string>('all');
  const [isExporting, setIsExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportSuccess, setExportSuccess] = useState<string | null>(null);

  const profile = useLiveQuery(() => db.profiles.get(userId), [userId]);

  const categories = useLiveQuery(
    () =>
      db.categories
        .where('user_id')
        .equals(userId)
        .filter((c) => c.deleted_at === null)
        .sortBy('name'),
    [userId],
    [],
  );

  const activities = useLiveQuery(
    () =>
      db.activities
        .where('user_id')
        .equals(userId)
        .filter((a) => a.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const products = useLiveQuery(
    () =>
      db.products
        .where('user_id')
        .equals(userId)
        .filter((p) => p.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const customers = useLiveQuery(
    () =>
      db.customers
        .where('user_id')
        .equals(userId)
        .filter((c) => c.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const sales = useLiveQuery(
    () =>
      db.sales
        .where('user_id')
        .equals(userId)
        .filter((s) => s.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const debtPayments = useLiveQuery(
    () =>
      db.debt_payments
        .where('user_id')
        .equals(userId)
        .filter((p) => p.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const expenses = useLiveQuery(
    () =>
      db.expenses
        .where('user_id')
        .equals(userId)
        .filter((e) => e.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const budgets = useLiveQuery(
    () =>
      db.budgets
        .where('user_id')
        .equals(userId)
        .filter((b) => b.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const losses = useLiveQuery(
    () =>
      db.losses
        .where('user_id')
        .equals(userId)
        .filter((l) => l.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const reminders = useLiveQuery(
    () =>
      db.reminders
        .where('user_id')
        .equals(userId)
        .filter((r) => r.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const isValidRange = Boolean(startDate && endDate && endDate >= startDate);

  const previewData = useMemo(() => {
    if (!isValidRange) {
      return null;
    }
    return buildFarmReportData({
      profile,
      categories,
      activities,
      products,
      customers,
      sales,
      debtPayments,
      expenses,
      budgets,
      losses,
      reminders,
      startDate,
      endDate,
      categoryId,
    });
  }, [
    isValidRange,
    profile,
    categories,
    activities,
    products,
    customers,
    sales,
    debtPayments,
    expenses,
    budgets,
    losses,
    reminders,
    startDate,
    endDate,
    categoryId,
  ]);

  const currency = profile?.currency || DEFAULT_CURRENCY;

  useBackOverlay(true, () => {
    if (!isExporting) onClose();
  });

  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !isExporting) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose, isExporting]);

  const handleSelectPreset = (nextPreset: DatePreset) => {
    setPreset(nextPreset);
    setExportError(null);
    setExportSuccess(null);
    if (nextPreset !== 'custom') {
      const range = computePresetRange(nextPreset);
      setStartDate(range.startDate);
      setEndDate(range.endDate);
    }
  };

  const handleStartDateChange = (value: string) => {
    setStartDate(value);
    setPreset('custom');
    setExportError(null);
    setExportSuccess(null);
  };

  const handleEndDateChange = (value: string) => {
    setEndDate(value);
    setPreset('custom');
    setExportError(null);
    setExportSuccess(null);
  };

  const handleDownloadPdf = async () => {
    if (!isValidRange) {
      setExportError('End date must be on or after the start date.');
      return;
    }

    setExportError(null);
    setExportSuccess(null);
    setIsExporting(true);

    try {
      const result = await downloadFarmReportPdf({
        userId,
        startDate,
        endDate,
        categoryId,
      });
      setExportSuccess(`Downloaded ${result.filename} (generated 100% offline).`);
    } catch (err) {
      setExportError(
        err instanceof Error ? err.message : 'Failed to generate the PDF report. Please try again.',
      );
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/75 p-3 sm:items-center sm:p-4"
      style={{ paddingTop: safeTop }}
      onClick={(event) => {
        if (event.target === event.currentTarget && !isExporting) {
          onClose();
        }
      }}
    >
      <Glass
        variant="regular"
        role="dialog"
        aria-modal="true"
        aria-labelledby="export-modal-title"
        className="flex max-h-[90svh] w-full max-w-xl flex-col rounded-3xl p-5 sm:p-6"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/15 pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-emerald-300/35 bg-emerald-500/25 text-emerald-200">
              <FileText className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="export-modal-title"
                className="truncate text-lg font-extrabold tracking-tight text-white sm:text-xl"
              >
                Export PDF Report
              </h2>
              <p className="truncate text-xs font-semibold text-slate-200/80 sm:text-sm">
                Print-ready A4 summary generated 100% offline
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            disabled={isExporting}
            aria-label="Close export PDF modal"
            className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-white/20 bg-white/[0.1] text-white transition-colors hover:bg-white/[0.2] disabled:cursor-not-allowed disabled:opacity-55"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-5 flex-1 space-y-5 overflow-y-auto pb-1">
          {/* Quick Date Range Presets */}
          <div className="space-y-2">
            <p className="text-xs font-extrabold tracking-wide text-emerald-200 uppercase">
              Date Range
            </p>
            <div className="flex flex-wrap gap-2" role="group" aria-label="Date range presets">
              {PRESET_OPTIONS.map((option) => {
                const isSelected = preset === option.id;
                return (
                  <button
                    key={option.id}
                    type="button"
                    onClick={() => handleSelectPreset(option.id)}
                    aria-pressed={isSelected}
                    className={`min-h-11 cursor-pointer rounded-xl border px-3.5 py-2 text-xs font-extrabold transition-colors sm:text-sm ${
                      isSelected
                        ? 'border-emerald-300 bg-emerald-500/30 text-white'
                        : 'border-white/15 bg-white/[0.08] text-slate-200 hover:bg-white/[0.15]'
                    }`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>

            <div className="grid grid-cols-1 gap-3 pt-1 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label
                  htmlFor="export-start-date"
                  className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-200 uppercase"
                >
                  <Calendar className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                  <span>Start Date</span>
                </label>
                <input
                  id="export-start-date"
                  type="date"
                  value={startDate}
                  max={endDate || undefined}
                  onChange={(event) => handleStartDateChange(event.target.value)}
                  className="min-h-12 w-full rounded-2xl border border-white/20 bg-white/[0.08] px-3.5 py-2.5 text-sm font-bold text-white focus:border-emerald-300 focus:bg-white/[0.12]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="export-end-date"
                  className="flex items-center gap-1.5 text-xs font-bold tracking-wide text-slate-200 uppercase"
                >
                  <Calendar className="h-3.5 w-3.5 text-emerald-300" aria-hidden="true" />
                  <span>End Date</span>
                </label>
                <input
                  id="export-end-date"
                  type="date"
                  value={endDate}
                  min={startDate || undefined}
                  onChange={(event) => handleEndDateChange(event.target.value)}
                  className="min-h-12 w-full rounded-2xl border border-white/20 bg-white/[0.08] px-3.5 py-2.5 text-sm font-bold text-white focus:border-emerald-300 focus:bg-white/[0.12]"
                />
              </div>
            </div>
          </div>

          {/* Category Filter */}
          <div className="space-y-1.5">
            <label
              htmlFor="export-category-filter"
              className="block text-xs font-extrabold tracking-wide text-emerald-200 uppercase"
            >
              Category Scope
            </label>
            <select
              id="export-category-filter"
              value={categoryId}
              onChange={(event) => {
                setCategoryId(event.target.value);
                setExportSuccess(null);
              }}
              className="min-h-12 w-full cursor-pointer rounded-2xl border border-white/20 bg-white/[0.08] px-4 py-2.5 text-sm font-bold text-white focus:border-emerald-300 focus:bg-white/[0.12]"
            >
              <option value="all" className="bg-slate-900 text-white">
                All Categories (Whole Farm)
              </option>
              {categories.map((category) => (
                <option key={category.id} value={category.id} className="bg-slate-900 text-white">
                  {category.name}
                </option>
              ))}
            </select>
          </div>

          {/* Live Preview of Matching Records */}
          <div className="space-y-2.5 rounded-2xl border border-white/15 bg-white/[0.06] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-extrabold tracking-wide text-emerald-200 uppercase">
                Report Preview
              </p>
              {previewData && (
                <span className="rounded-full border border-white/15 bg-white/[0.08] px-2.5 py-0.5 text-xs font-bold text-slate-100">
                  Net Cash Flow:{' '}
                  <strong
                    className={
                      previewData.summary.netCashFlow >= 0 ? 'text-emerald-200' : 'text-rose-200'
                    }
                  >
                    {formatCurrencyAmount(previewData.summary.netCashFlow, currency)}
                  </strong>
                </span>
              )}
            </div>

            {!isValidRange ? (
              <p className="text-sm font-semibold text-rose-200">
                Please choose a valid date range where the end date is on or after the start date.
              </p>
            ) : (
              <>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
                    <p className="text-[11px] font-bold tracking-wide text-slate-300 uppercase">
                      Sales
                    </p>
                    <p className="mt-1 text-xl font-extrabold text-white">
                      {previewData?.summary.salesCount ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
                    <p className="text-[11px] font-bold tracking-wide text-slate-300 uppercase">
                      Expenses
                    </p>
                    <p className="mt-1 text-xl font-extrabold text-white">
                      {previewData?.summary.expensesCount ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
                    <p className="text-[11px] font-bold tracking-wide text-slate-300 uppercase">
                      Active Debtors
                    </p>
                    <p className="mt-1 text-xl font-extrabold text-rose-200">
                      {previewData?.summary.activeDebtorsCount ?? 0}
                    </p>
                  </div>
                  <div className="rounded-xl border border-white/10 bg-white/[0.06] p-3">
                    <p className="text-[11px] font-bold tracking-wide text-slate-300 uppercase">
                      Losses
                    </p>
                    <p className="mt-1 text-xl font-extrabold text-amber-200">
                      {previewData?.summary.lossesCount ?? 0}
                    </p>
                  </div>
                </div>

                {previewData && (
                  <p className="text-xs font-semibold text-slate-200/80">
                    Includes {previewData.summary.budgetsCount} active{' '}
                    {previewData.summary.budgetsCount === 1 ? 'budget' : 'budgets'}
                    {previewData.summary.remindersCount > 0
                      ? ` and ${previewData.summary.remindersCount} open ${previewData.summary.remindersCount === 1 ? 'reminder' : 'reminders'} in the appendix.`
                      : '.'}
                  </p>
                )}
              </>
            )}
          </div>

          {exportError && (
            <div
              role="alert"
              className="rounded-2xl border border-red-400/55 bg-red-950/70 px-4 py-3 text-sm font-semibold text-red-100"
            >
              {exportError}
            </div>
          )}

          {exportSuccess && (
            <div
              role="status"
              className="flex items-center gap-2 rounded-2xl border border-emerald-300/45 bg-emerald-950/60 px-4 py-3 text-sm font-semibold text-emerald-100"
            >
              <Check className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
              <span>{exportSuccess}</span>
            </div>
          )}

          <button
            type="button"
            onClick={() => void handleDownloadPdf()}
            disabled={isExporting || !isValidRange}
            className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-300/60 bg-emerald-500 px-5 py-3 text-base font-extrabold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isExporting ? (
              <>
                <Loader2 className="h-5 w-5 shrink-0 animate-spin" aria-hidden="true" />
                <span>Generating PDF Report…</span>
              </>
            ) : (
              <>
                <Download className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>Download PDF Report</span>
              </>
            )}
          </button>
        </div>
      </Glass>
    </div>
  );
}

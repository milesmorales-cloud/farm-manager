import type { Activity, Category, DebtPayment, Expense, Loss, Sale } from './db';

export type ProfitPeriod = 'month' | '30d' | 'all';

export const GENERAL_ACTIVITY_NAME = 'General / Unassigned';

export interface ProfitRow {
  activityId: string | null;
  activityName: string;
  categoryName: string;
  cashIn: number;
  expenses: number;
  netCash: number;
  losses: number;
}

export interface ProfitSummary {
  cashIn: number;
  expensesTotal: number;
  netCash: number;
  lossesTotal: number;
  rows: ProfitRow[];
}

export interface ProfitInput {
  sales: Sale[];
  debtPayments: DebtPayment[];
  expenses: Expense[];
  losses: Loss[];
  activities: Activity[];
  categories: Category[];
  period: ProfitPeriod;
  now: Date;
}

function toLocalIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Inclusive start date (YYYY-MM-DD) for a period, or null for all time. */
export function getPeriodStart(period: ProfitPeriod, now: Date): string | null {
  if (period === 'all') return null;
  if (period === 'month') return `${toLocalIso(now).slice(0, 7)}-01`;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 30);
  return toLocalIso(start);
}

const round2 = (value: number): number => Math.round(value * 100) / 100;

interface Bucket {
  cashIn: number;
  expenses: number;
  losses: number;
}

export function calculateProfitSummary(input: ProfitInput): ProfitSummary {
  const { activities, categories, period, now } = input;
  const start = getPeriodStart(period, now);
  const inPeriod = (date: string): boolean => start === null || date >= start;

  // Debt payments attribute to their sale's activity even if the sale itself is outside the period.
  const saleActivity = new Map<string, string | null>();
  for (const sale of input.sales) saleActivity.set(sale.id, sale.activity_id);

  const buckets = new Map<string | null, Bucket>();
  const bucketFor = (id: string | null): Bucket => {
    let bucket = buckets.get(id);
    if (!bucket) {
      bucket = { cashIn: 0, expenses: 0, losses: 0 };
      buckets.set(id, bucket);
    }
    return bucket;
  };

  let cashIn = 0;
  let expensesTotal = 0;
  let lossesTotal = 0;

  for (const sale of input.sales) {
    if (sale.deleted_at !== null || !inPeriod(sale.sale_date)) continue;
    cashIn += sale.amount_paid;
    bucketFor(sale.activity_id).cashIn += sale.amount_paid;
  }
  for (const payment of input.debtPayments) {
    if (payment.deleted_at !== null || !inPeriod(payment.payment_date)) continue;
    cashIn += payment.amount;
    bucketFor(saleActivity.get(payment.sale_id) ?? null).cashIn += payment.amount;
  }
  for (const expense of input.expenses) {
    if (expense.deleted_at !== null || !inPeriod(expense.expense_date)) continue;
    expensesTotal += expense.amount;
    bucketFor(expense.activity_id).expenses += expense.amount;
  }
  for (const loss of input.losses) {
    if (loss.deleted_at !== null || !inPeriod(loss.loss_date)) continue;
    lossesTotal += loss.estimated_value;
    bucketFor(loss.activity_id).losses += loss.estimated_value;
  }

  const categoryNames = new Map(categories.map((c) => [c.id, c.name]));
  const activityMap = new Map(activities.map((a) => [a.id, a]));

  const rows: ProfitRow[] = [];
  for (const [activityId, bucket] of buckets) {
    if (bucket.cashIn <= 0 && bucket.expenses <= 0 && bucket.losses <= 0) continue;
    const activity = activityId === null ? undefined : activityMap.get(activityId);
    const isGeneral = activityId === null || !activity;
    rows.push({
      activityId,
      activityName: isGeneral ? GENERAL_ACTIVITY_NAME : activity.name,
      categoryName: isGeneral ? 'General' : (categoryNames.get(activity.category_id) ?? 'Uncategorized'),
      cashIn: round2(bucket.cashIn),
      expenses: round2(bucket.expenses),
      netCash: round2(bucket.cashIn - bucket.expenses),
      losses: round2(bucket.losses),
    });
  }
  rows.sort((a, b) => b.netCash - a.netCash || b.cashIn - a.cashIn);

  return {
    cashIn: round2(cashIn),
    expensesTotal: round2(expensesTotal),
    netCash: round2(cashIn - expensesTotal),
    lossesTotal: round2(lossesTotal),
    rows,
  };
}

import { describe, expect, it } from 'vitest';
import type { Activity, Category, DebtPayment, Expense, Loss, Sale } from './db';
import { calculateProfitSummary, GENERAL_ACTIVITY_NAME, type ProfitInput } from './profitMetrics';

const base = { created_at: '', updated_at: '', deleted_at: null, user_id: 'u' };
const now = new Date(2026, 11, 28, 10, 0, 0); // 2026-12-28

const categories = [
  { ...base, id: 'c1', name: 'Livestock', slug: 'livestock', type: 'livestock', description: null, is_default: true },
] as Category[];
const activities = [
  { ...base, id: 'a1', category_id: 'c1', name: 'Broilers', status: 'active', notes: null, started_at: null },
  { ...base, id: 'a2', category_id: 'c1', name: 'Goats', status: 'active', notes: null, started_at: null },
] as Activity[];

const sale = (id: string, activity_id: string | null, amount_paid: number, sale_date: string, extra: Partial<Sale> = {}) =>
  ({ ...base, id, category_id: 'c1', activity_id, product_id: null, customer_id: null, quantity: 1, unit_price: 0,
    total_amount: amount_paid, amount_paid, payment_status: 'paid', sale_date, notes: null, ...extra }) as Sale;
const payment = (id: string, sale_id: string, amount: number, payment_date: string) =>
  ({ ...base, id, sale_id, customer_id: 'x', amount, payment_date, payment_method: null, notes: null }) as DebtPayment;
const expense = (id: string, activity_id: string | null, amount: number, expense_date: string) =>
  ({ ...base, id, activity_id, budget_id: null, expense_date, title: 't', amount, notes: null }) as Expense;
const loss = (id: string, activity_id: string | null, estimated_value: number, loss_date: string) =>
  ({ ...base, id, activity_id, loss_date, reason: 'r', quantity: null, estimated_value, notes: null }) as Loss;

const run = (over: Partial<ProfitInput>) =>
  calculateProfitSummary({ sales: [], debtPayments: [], expenses: [], losses: [], activities, categories, period: 'all', now, ...over });

describe('calculateProfitSummary', () => {
  it('counts cash, partial sales and attributes debt repayments to the sale activity', () => {
    const s = run({
      sales: [
        sale('s1', 'a1', 1000, '2026-12-10'),
        sale('s2', 'a2', 300, '2026-12-11', { total_amount: 1000, payment_status: 'partial' }),
      ],
      debtPayments: [payment('p1', 's2', 200, '2026-12-20')],
    });
    expect(s.cashIn).toBe(1500);
    const goats = s.rows.find((r) => r.activityId === 'a2');
    expect(goats?.cashIn).toBe(500);
    expect(goats?.categoryName).toBe('Livestock');
    expect(s.rows[0].activityName).toBe('Broilers');
  });

  it('falls back to General when the linked sale is missing', () => {
    const s = run({ debtPayments: [payment('p1', 'missing', 50, '2026-12-20')] });
    expect(s.rows[0].activityName).toBe(GENERAL_ACTIVITY_NAME);
    expect(s.rows[0].cashIn).toBe(50);
  });

  it('groups general expenses and deducts them from netCash', () => {
    const s = run({
      sales: [sale('s1', 'a1', 1000, '2026-12-10')],
      expenses: [expense('e1', null, 400, '2026-12-12'), expense('e2', 'a1', 100, '2026-12-12')],
    });
    expect(s.expensesTotal).toBe(500);
    expect(s.netCash).toBe(500);
    const general = s.rows.find((r) => r.activityId === null);
    expect(general?.activityName).toBe(GENERAL_ACTIVITY_NAME);
    expect(general?.expenses).toBe(400);
    expect(general?.netCash).toBe(-400);
    expect(s.rows[s.rows.length - 1].activityId).toBeNull();
  });

  it('tracks losses without reducing netCash', () => {
    const s = run({
      sales: [sale('s1', 'a1', 1000, '2026-12-10')],
      losses: [loss('l1', 'a1', 250, '2026-12-11'), loss('l2', null, 50, '2026-12-11')],
    });
    expect(s.lossesTotal).toBe(300);
    expect(s.netCash).toBe(1000);
    expect(s.rows.find((r) => r.activityId === 'a1')?.losses).toBe(250);
  });

  it('excludes soft-deleted rows', () => {
    const s = run({
      sales: [sale('s1', 'a1', 1000, '2026-12-10', { deleted_at: 'x' })],
      expenses: [{ ...expense('e1', 'a1', 10, '2026-12-10'), deleted_at: 'x' }],
    });
    expect(s.cashIn).toBe(0);
    expect(s.expensesTotal).toBe(0);
    expect(s.rows).toEqual([]);
  });

  it('filters by period', () => {
    const input = {
      sales: [
        sale('s1', 'a1', 100, '2026-12-05'), // month + 30d
        sale('s2', 'a1', 200, '2026-12-01'), // month + 30d
        sale('s3', 'a1', 400, '2026-11-30'), // 30d only (cutoff 2026-11-28)
        sale('s4', 'a1', 800, '2026-10-01'), // all only
      ],
    };
    expect(run({ ...input, period: 'month' }).cashIn).toBe(300);
    expect(run({ ...input, period: '30d' }).cashIn).toBe(700);
    expect(run({ ...input, period: 'all' }).cashIn).toBe(1500);
  });

  it('handles negative netCash', () => {
    const s = run({
      sales: [sale('s1', 'a1', 100, '2026-12-10')],
      expenses: [expense('e1', 'a1', 350, '2026-12-10')],
    });
    expect(s.netCash).toBe(-250);
    expect(s.rows[0].netCash).toBe(-250);
  });
});

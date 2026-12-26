import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  puts: [] as Array<Record<string, unknown>>,
  enqueue: vi.fn(),
}));

vi.mock('./sync', () => ({ syncAll: vi.fn(async () => ({ skipped: false })) }));
vi.mock('./db', () => ({
  db: {
    products: {
      get: vi.fn(async () => ({
        id: 'p1',
        category_id: 'c1',
        default_unit_price: 2000,
        deleted_at: null,
      })),
    },
    sales: {
      put: vi.fn(async (row: Record<string, unknown>) => {
        mocks.puts.push(row);
      }),
    },
    sync_queue: {},
    transaction: vi.fn(async (...args: unknown[]) => {
      const fn = args[args.length - 1] as () => Promise<void>;
      await fn();
    }),
  },
  enqueueSync: mocks.enqueue,
}));

import { recordSplitSale } from './salesActions';

const base = {
  activity_id: 'a1',
  product_id: 'p1',
  sale_date: '2026-12-26',
  total_quantity: 50,
  unit_price: 2000,
  notes: null,
};

describe('recordSplitSale', () => {
  beforeEach(() => {
    mocks.puts.length = 0;
    mocks.enqueue.mockClear();
  });

  it('splits 50L @ 2000 into cash + two debtor rows', async () => {
    const sales = await recordSplitSale('u1', {
      ...base,
      debtorSplits: [
        { customer_id: 'regan', amount: 3000 },
        { customer_id: 'juma', amount: 2000 },
      ],
    });

    expect(sales).toHaveLength(3);
    const [cash, regan, juma] = sales;
    expect(cash).toMatchObject({
      customer_id: null,
      quantity: 47.5,
      total_amount: 95000,
      amount_paid: 95000,
      payment_status: 'paid',
    });
    expect(regan).toMatchObject({
      customer_id: 'regan',
      quantity: 1.5,
      total_amount: 3000,
      amount_paid: 0,
      payment_status: 'unpaid',
    });
    expect(juma).toMatchObject({
      customer_id: 'juma',
      quantity: 1,
      total_amount: 2000,
      amount_paid: 0,
      payment_status: 'unpaid',
    });
    expect(mocks.puts).toHaveLength(3);
    expect(mocks.enqueue).toHaveBeenCalledTimes(3);
  });

  it('omits the cash row when debtors cover the whole sale', async () => {
    const sales = await recordSplitSale('u1', {
      ...base,
      debtorSplits: [{ customer_id: 'regan', amount: 100000 }],
    });
    expect(sales).toHaveLength(1);
    expect(sales[0].payment_status).toBe('unpaid');
  });

  it('rejects debtor totals above the grand total or zero', async () => {
    await expect(
      recordSplitSale('u1', { ...base, debtorSplits: [{ customer_id: 'r', amount: 100001 }] }),
    ).rejects.toThrow(/exceed/);
    await expect(recordSplitSale('u1', { ...base, debtorSplits: [] })).rejects.toThrow();
    expect(mocks.puts).toHaveLength(0);
  });
});

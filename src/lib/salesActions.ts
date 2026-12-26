import {
  db,
  enqueueSync,
  type Customer,
  type DebtPayment,
  type Sale,
} from './db';
import { syncAll } from './sync';

const pendingSyncTimers = new Map<string, number>();

function triggerBackgroundSync(userId: string): void {
  if (!userId) {
    return;
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return;
  }

  void syncAll(userId)
    .then((result) => {
      if (
        result.skipped &&
        typeof window !== 'undefined' &&
        (typeof navigator === 'undefined' || navigator.onLine)
      ) {
        const existingTimer = pendingSyncTimers.get(userId);
        if (existingTimer !== undefined) {
          window.clearTimeout(existingTimer);
        }
        const timerId = window.setTimeout(() => {
          pendingSyncTimers.delete(userId);
          void syncAll(userId).catch(() => {
            // Sync errors are persisted in sync_queue and surfaced by SyncStatusBadge
          });
        }, 600);
        pendingSyncTimers.set(userId, timerId);
      }
    })
    .catch(() => {
      // Sync errors are persisted in sync_queue and surfaced by SyncStatusBadge
    });
}

export interface CreateCustomerInput {
  name: string;
  phone?: string | null;
  notes?: string | null;
}

function toCustomerPayload(customer: Customer): Record<string, unknown> {
  return {
    id: customer.id,
    user_id: customer.user_id,
    name: customer.name,
    phone: customer.phone ?? null,
    notes: customer.notes ?? null,
    created_at: customer.created_at,
    updated_at: customer.updated_at,
    deleted_at: customer.deleted_at ?? null,
  };
}

export async function createCustomer(
  userId: string,
  input: CreateCustomerInput,
): Promise<Customer> {
  const name = input.name.trim();
  if (!name) {
    throw new Error('Customer name is required.');
  }

  const phone = input.phone?.trim() || null;
  const notes = input.notes?.trim() || null;
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  let createdCustomer!: Customer;

  await db.transaction('rw', db.customers, db.sync_queue, async () => {
    createdCustomer = {
      id,
      user_id: userId,
      name,
      phone,
      notes,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await db.customers.put(createdCustomer);
    await enqueueSync('customers', createdCustomer.id, toCustomerPayload(createdCustomer));
  });

  triggerBackgroundSync(userId);
  return createdCustomer;
}

export async function softDeleteCustomer(id: string): Promise<Customer | null> {
  const now = new Date().toISOString();
  let deletedCustomer: Customer | null = null;

  await db.transaction('rw', db.customers, db.sync_queue, async () => {
    const existing = await db.customers.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    deletedCustomer = {
      id: existing.id,
      user_id: existing.user_id,
      name: existing.name,
      phone: existing.phone ?? null,
      notes: existing.notes ?? null,
      created_at: existing.created_at,
      deleted_at: now,
      updated_at: now,
    };

    await db.customers.put(deletedCustomer);
    await enqueueSync('customers', deletedCustomer.id, toCustomerPayload(deletedCustomer));
  });

  if (deletedCustomer) {
    triggerBackgroundSync((deletedCustomer as Customer).user_id);
  }
  return deletedCustomer;
}

export interface RecordSaleInput {
  activity_id: string | null;
  product_id: string;
  customer_id?: string | null;
  sale_date: string;
  quantity: number;
  unit_price?: number | null;
  amount_paid: number;
  notes?: string | null;
}

export async function recordSale(
  userId: string,
  input: RecordSaleInput,
): Promise<Sale> {
  const quantity = Number(input.quantity);
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Quantity must be a positive number.');
  }

  const amountPaid = Number(input.amount_paid ?? 0);
  if (!Number.isFinite(amountPaid) || amountPaid < 0) {
    throw new Error('Amount paid must be a valid non-negative number.');
  }

  const saleDate = input.sale_date.trim();
  if (!saleDate) {
    throw new Error('Sale date is required.');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  let createdSale!: Sale;

  await db.transaction('rw', db.products, db.sales, db.sync_queue, async () => {
    const product = await db.products.get(input.product_id);
    if (!product || product.deleted_at !== null) {
      throw new Error('Selected product was not found.');
    }

    const unitPrice =
      input.unit_price !== undefined && Number.isFinite(Number(input.unit_price))
        ? Number(input.unit_price)
        : product.default_unit_price;

    const totalAmount = Math.round(quantity * unitPrice * 100) / 100;

    const paymentStatus: Sale['payment_status'] =
      amountPaid >= totalAmount
        ? 'paid'
        : amountPaid === 0
          ? 'unpaid'
          : 'partial';

    createdSale = {
      id,
      user_id: userId,
      category_id: product.category_id,
      activity_id: input.activity_id,
      product_id: input.product_id,
      customer_id: input.customer_id ?? null,
      quantity,
      unit_price: unitPrice,
      total_amount: totalAmount,
      amount_paid: amountPaid,
      payment_status: paymentStatus,
      sale_date: saleDate,
      notes: input.notes?.trim() || null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await db.sales.put(createdSale);
    await enqueueSync('sales', createdSale.id, { ...createdSale });
  });

  triggerBackgroundSync(userId);
  return createdSale;
}

export interface DebtorSplit {
  customer_id: string;
  amount: number;
}

export interface RecordSplitSaleInput {
  activity_id: string | null;
  product_id: string;
  sale_date: string;
  total_quantity: number;
  unit_price: number;
  notes?: string | null;
  debtorSplits: DebtorSplit[];
}

export async function recordSplitSale(
  userId: string,
  input: RecordSplitSaleInput,
): Promise<Sale[]> {
  const totalQuantity = Number(input.total_quantity);
  const unitPrice = Number(input.unit_price);
  if (!Number.isFinite(totalQuantity) || totalQuantity <= 0) {
    throw new Error('Quantity must be a positive number.');
  }
  if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
    throw new Error('Unit price must be a positive number.');
  }
  const saleDate = input.sale_date.trim();
  if (!saleDate) {
    throw new Error('Sale date is required.');
  }
  for (const split of input.debtorSplits) {
    if (!split.customer_id) {
      throw new Error('Each debtor split needs a customer.');
    }
    if (!Number.isFinite(split.amount) || split.amount <= 0) {
      throw new Error('Each debtor amount must be greater than zero.');
    }
  }

  const grandTotal = Math.round(totalQuantity * unitPrice * 100) / 100;
  const totalDebt =
    Math.round(input.debtorSplits.reduce((sum, s) => sum + s.amount, 0) * 100) / 100;
  if (!(totalDebt > 0)) {
    throw new Error('Debtor amounts must add up to more than zero.');
  }
  if (totalDebt > grandTotal) {
    throw new Error('Debtor amounts cannot exceed the sale total.');
  }

  const debtorQtys = input.debtorSplits.map((s) => Number((s.amount / unitPrice).toFixed(2)));
  const sumDebtorQty = debtorQtys.reduce((sum, q) => sum + q, 0);
  const cashAmount = Math.round((grandTotal - totalDebt) * 100) / 100;
  const cashQty = Number((totalQuantity - sumDebtorQty).toFixed(2));

  const now = new Date().toISOString();
  const created: Sale[] = [];

  await db.transaction('rw', db.products, db.sales, db.sync_queue, async () => {
    const product = await db.products.get(input.product_id);
    if (!product || product.deleted_at !== null) {
      throw new Error('Selected product was not found.');
    }

    const base = {
      user_id: userId,
      category_id: product.category_id,
      activity_id: input.activity_id,
      product_id: input.product_id,
      unit_price: unitPrice,
      sale_date: saleDate,
      notes: input.notes?.trim() || null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    if (cashAmount > 0 && cashQty > 0) {
      created.push({
        ...base,
        id: crypto.randomUUID(),
        customer_id: null,
        quantity: cashQty,
        total_amount: cashAmount,
        amount_paid: cashAmount,
        payment_status: 'paid',
      });
    }

    input.debtorSplits.forEach((split, i) => {
      created.push({
        ...base,
        id: crypto.randomUUID(),
        customer_id: split.customer_id,
        quantity: debtorQtys[i],
        total_amount: split.amount,
        amount_paid: 0,
        payment_status: 'unpaid',
      });
    });

    for (const sale of created) {
      await db.sales.put(sale);
      await enqueueSync('sales', sale.id, { ...sale });
    }
  });

  triggerBackgroundSync(userId);
  return created;
}

export interface ApproveDebtPaymentInput {
  customer_id: string;
  sale_id: string;
  amount: number;
  payment_date: string;
  notes?: string | null;
}

export async function approveDebtPayment(
  userId: string,
  input: ApproveDebtPaymentInput,
): Promise<{ sale: Sale; payment: DebtPayment & { approved_by_owner: boolean } }> {
  const amount = Number(input.amount);
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Payment amount must be a positive number.');
  }

  const paymentDate = input.payment_date.trim();
  if (!paymentDate) {
    throw new Error('Payment date is required.');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  let updatedSale!: Sale;
  let createdPayment!: DebtPayment & { approved_by_owner: boolean };

  await db.transaction(
    'rw',
    db.sales,
    db.debt_payments,
    db.sync_queue,
    async () => {
      const sale = await db.sales.get(input.sale_id);
      if (!sale || sale.deleted_at !== null) {
        throw new Error('Sale was not found.');
      }

      const existingPayments = await db.debt_payments
        .where('sale_id')
        .equals(input.sale_id)
        .filter((p) => p.deleted_at === null)
        .toArray();

      const totalPaid = sale.amount_paid + existingPayments.reduce((sum, p) => sum + p.amount, 0);
      const remainingBefore = sale.total_amount - totalPaid;

      if (amount > remainingBefore) {
        throw new Error('Payment amount exceeds the remaining balance.');
      }

      createdPayment = {
        id,
        user_id: userId,
        sale_id: input.sale_id,
        customer_id: input.customer_id,
        amount,
        payment_date: paymentDate,
        payment_method: null,
        notes: input.notes?.trim() || null,
        approved_by_owner: true,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };

      await db.debt_payments.put(createdPayment);
      await enqueueSync('debt_payments', createdPayment.id, { ...createdPayment });

      const remaining = sale.total_amount - (totalPaid + amount);

      updatedSale = {
        ...sale,
        payment_status: remaining <= 0 ? 'paid' : 'partial',
        updated_at: now,
      };

      await db.sales.put(updatedSale);
      await enqueueSync('sales', updatedSale.id, { ...updatedSale });
    },
  );

  triggerBackgroundSync(userId);
  return { sale: updatedSale, payment: createdPayment };
}

export async function markSaleFullyPaid(userId: string, saleId: string): Promise<Sale> {
  const now = new Date().toISOString();

  await db.transaction(
    'rw',
    db.sales,
    db.debt_payments,
    db.sync_queue,
    async () => {
      const sale = await db.sales.get(saleId);
      if (!sale || sale.deleted_at !== null) {
        throw new Error('Sale was not found.');
      }

      const existingPayments = await db.debt_payments
        .where('sale_id')
        .equals(saleId)
        .filter((p) => p.deleted_at === null)
        .toArray();

      const totalPaid = sale.amount_paid + existingPayments.reduce((sum, p) => sum + p.amount, 0);
      const remaining = sale.total_amount - totalPaid;

      if (remaining <= 0) {
        const alreadyPaid: Sale = { ...sale, payment_status: 'paid', updated_at: now };
        await db.sales.put(alreadyPaid);
        await enqueueSync('sales', alreadyPaid.id, { ...alreadyPaid });
        return;
      }

      const id = crypto.randomUUID();
      const payment: DebtPayment & { approved_by_owner: boolean } = {
        id,
        user_id: userId,
        sale_id: saleId,
        customer_id: sale.customer_id!,
        amount: remaining,
        payment_date: now.slice(0, 10),
        payment_method: null,
        notes: null,
        approved_by_owner: true,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };

      await db.debt_payments.put(payment);
      await enqueueSync('debt_payments', payment.id, { ...payment });

      const fullyPaid: Sale = { ...sale, payment_status: 'paid', updated_at: now };
      await db.sales.put(fullyPaid);
      await enqueueSync('sales', fullyPaid.id, { ...fullyPaid });
    },
  );

  triggerBackgroundSync(userId);

  const updatedSale = await db.sales.get(saleId);
  if (!updatedSale) {
    throw new Error('Sale was not found.');
  }
  return updatedSale;
}

export async function softDeleteSale(id: string): Promise<Sale | null> {
  const now = new Date().toISOString();
  let deletedSale: Sale | null = null;

  await db.transaction('rw', db.sales, db.debt_payments, db.sync_queue, async () => {
    const existing = await db.sales.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    deletedSale = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    await db.sales.put(deletedSale);
    await enqueueSync('sales', deletedSale.id, { ...deletedSale });

    const payments = await db.debt_payments
      .where('sale_id')
      .equals(id)
      .filter((p) => p.deleted_at === null)
      .toArray();

    for (const payment of payments) {
      const deletedPayment = {
        ...payment,
        deleted_at: now,
        updated_at: now,
      };
      await db.debt_payments.put(deletedPayment);
      await enqueueSync('debt_payments', deletedPayment.id, { ...deletedPayment });
    }
  });

  if (deletedSale) {
    triggerBackgroundSync((deletedSale as Sale).user_id);
  }
  return deletedSale;
}

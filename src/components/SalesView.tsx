import { Glass } from 'glisse';
import {
  Calculator,
  Calendar,
  CreditCard,
  LayoutList,
  Plus,
  ShoppingCart,
  Tag,
  Trash2,
  Users,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import type { Category, Product, Sale } from '../lib/db';
import {
  createCustomer,
  markSaleFullyPaid,
  recordSale,
  recordSplitSale,
  softDeleteSale,
} from '../lib/salesActions';
import { formatCurrencyAmount } from '../lib/farmActions';

type PaymentMode = 'paid' | 'credit' | 'partial';

interface SplitRow {
  key: string;
  customer_id: string;
  amount: string;
}

function newSplitRow(): SplitRow {
  return { key: crypto.randomUUID(), customer_id: '', amount: '' };
}

interface SalesViewProps {
  userId: string;
  currency: string;
}

function weekStart(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() - d.getDay());
  return d.toISOString().slice(0, 10);
}

function monthStart(iso: string): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(1);
  return d.toISOString().slice(0, 10);
}

const PAYMENT_MODES: ReadonlyArray<PaymentMode> = ['paid', 'credit', 'partial'];

const DATE_FILTERS: ReadonlyArray<'today' | 'week' | 'month' | 'custom'> = [
  'today',
  'week',
  'month',
  'custom',
];

export default function SalesView({ userId, currency }: SalesViewProps) {
  const today = new Date().toISOString().slice(0, 10);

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
        .sortBy('name'),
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

  const categoryById = useMemo(
    () => new Map((categories ?? []).map((c) => [c.id, c])),
    [categories],
  );
  const activityById = useMemo(
    () => new Map((activities ?? []).map((a) => [a.id, a])),
    [activities],
  );
  const productById = useMemo(
    () => new Map((products ?? []).map((p) => [p.id, p])),
    [products],
  );
  const customerById = useMemo(
    () => new Map((customers ?? []).map((c) => [c.id, c])),
    [customers],
  );
  const paymentsBySale = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of debtPayments ?? []) {
      map.set(p.sale_id, (map.get(p.sale_id) ?? 0) + p.amount);
    }
    return map;
  }, [debtPayments]);

  const saleBalance = useCallback(
    (sale: Sale) =>
      sale.total_amount - sale.amount_paid - (paymentsBySale.get(sale.id) ?? 0),
    [paymentsBySale],
  );

  // ---- Quick sale form state ----
  const [selectedProductId, setSelectedProductId] = useState<string | null>(null);
  const [quantity, setQuantity] = useState('1');
  const [unitPrice, setUnitPrice] = useState('');
    const [paymentMode, setPaymentMode] = useState<PaymentMode>('paid');
  const [debtorId, setDebtorId] = useState<string | null>(null);
  const [newDebtorName, setNewDebtorName] = useState('');
  const [newDebtorPhone, setNewDebtorPhone] = useState('');
  const [addingDebtor, setAddingDebtor] = useState(false);
  const [quickAddError, setQuickAddError] = useState('');
  const [splitRows, setSplitRows] = useState<SplitRow[]>(() => [newSplitRow()]);
  const [saleDate, setSaleDate] = useState(today);
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(false);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);

  const selectedProduct = useMemo(() => productById.get(selectedProductId ?? ''), [
    selectedProductId,
    productById,
  ]);

  const unitPriceNum = useMemo(() => {
    if (selectedProduct) {
      return selectedProduct.default_unit_price;
    }
    const parsed = Number(unitPrice);
    return Number.isFinite(parsed) ? parsed : 0;
  }, [selectedProduct, unitPrice]);

  const quantityNum = Number(quantity) || 0;
  const liveTotal = Math.round(quantityNum * unitPriceNum * 100) / 100;
  const effectivePaid = paymentMode === 'paid' ? liveTotal : 0;
  const splitDebtTotal = useMemo(
    () =>
      Math.round(splitRows.reduce((sum, r) => sum + (Number(r.amount) || 0), 0) * 100) / 100,
    [splitRows],
  );
  const splitDebtorCount = splitRows.filter((r) => Number(r.amount) > 0).length;
  const splitOverLimit = paymentMode === 'partial' && splitDebtTotal > liveTotal;
  const splitCash = Math.round((liveTotal - splitDebtTotal) * 100) / 100;

  const updateSplitRow = useCallback((key: string, patch: Partial<SplitRow>) => {
    setSplitRows((rows) => rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  }, []);
  const addSplitRow = useCallback(() => {
    setSplitRows((rows) => [...rows, newSplitRow()]);
  }, []);
  const removeSplitRow = useCallback((key: string) => {
    setSplitRows((rows) => (rows.length > 1 ? rows.filter((r) => r.key !== key) : [newSplitRow()]));
  }, []);

  const groupedProducts = useMemo(() => {
    const map = new Map<
      string,
      { category: Category; entries: Array<{ activityName: string; products: Product[] }> }
    >();
    for (const product of products ?? []) {
      const category = categoryById.get(product.category_id);
      if (!category) {
        continue;
      }
      let catEntry = map.get(category.id);
      if (!catEntry) {
        catEntry = { category, entries: [] };
        map.set(category.id, catEntry);
      }
      const activity = activityById.get(product.activity_id ?? '');
      const activityName = activity ? activity.name : 'Uncategorized';
      let entry = catEntry.entries.find((e) => e.activityName === activityName);
      if (!entry) {
        entry = { activityName, products: [] };
        catEntry.entries.push(entry);
      }
      entry.products.push(product);
    }
    return Array.from(map.values());
  }, [products, categoryById, activityById]);

  // ---- Filters ----
  const [dateFilter, setDateFilter] = useState<'today' | 'week' | 'month' | 'custom'>('today');
  const [customStart, setCustomStart] = useState(today);
  const [customEnd, setCustomEnd] = useState(today);
  const [categoryFilter, setCategoryFilter] = useState<string | null>(null);

  const [rangeStart, rangeEnd] = useMemo(() => {
    if (dateFilter === 'today') return [today, today];
    if (dateFilter === 'week') return [weekStart(today), today];
    if (dateFilter === 'month') return [monthStart(today), today];
    return [customStart, customEnd];
  }, [dateFilter, today, customStart, customEnd]);

  const filteredSales = useMemo(() => {
    return (sales ?? []).filter((sale) => {
      if (sale.sale_date < rangeStart || sale.sale_date > rangeEnd) {
        return false;
      }
      if (categoryFilter) {
        const product = productById.get(sale.product_id!);
        if (!product || product.category_id !== categoryFilter) {
          return false;
        }
      }
      return true;
    });
  }, [sales, productById, rangeStart, rangeEnd, categoryFilter]);

  const totalSalesValue = useMemo(
    () => filteredSales.reduce((sum, s) => sum + s.total_amount, 0),
    [filteredSales],
  );
  const collectedCash = useMemo(
    () =>
      filteredSales.reduce((sum, s) => sum + s.amount_paid + (paymentsBySale.get(s.id) ?? 0), 0),
    [filteredSales, paymentsBySale],
  );
  const owedByDebtors = useMemo(
    () =>
      filteredSales.reduce((sum, s) => {
        const balance = saleBalance(s);
        return sum + (balance > 0 ? balance : 0);
      }, 0),
    [filteredSales, saleBalance],
  );
  const totalQuantity = useMemo(
    () => filteredSales.reduce((sum, s) => sum + s.quantity, 0),
    [filteredSales],
  );

  const quantityByProduct = useMemo(() => {
    const map = new Map<string, { name: string; unit: string; qty: number }>();
    for (const sale of filteredSales) {
      const product = productById.get(sale.product_id!);
      if (!product) continue;
      const current = map.get(product.id) ?? { name: product.name, unit: product.unit, qty: 0 };
      current.qty += sale.quantity;
      map.set(product.id, current);
    }
    return Array.from(map.values()).sort((a, b) => b.qty - a.qty);
  }, [filteredSales, productById]);

  const handleRecordSale = useCallback(async () => {
    setFormError('');
    setFormSuccess('');

    if (!selectedProduct) {
      setFormError('Please select a product.');
      return;
    }
    if (!quantityNum || quantityNum <= 0) {
      setFormError('Quantity must be greater than zero.');
      return;
    }
    if (!saleDate) {
      setFormError('Sale date is required.');
      return;
    }
    if (paymentMode === 'credit' && !debtorId) {
      setFormError('Please select or add a debtor for credit sales.');
      return;
    }
    const splits = splitRows
      .filter((r) => r.customer_id || Number(r.amount) > 0)
      .map((r) => ({ customer_id: r.customer_id, amount: Number(r.amount) || 0 }));
    if (paymentMode === 'partial') {
      if (splits.some((r) => !r.customer_id || r.amount <= 0)) {
        setFormError('Each debtor needs a customer and an amount greater than zero.');
        return;
      }
      if (splits.length === 0) {
        setFormError('Add at least one debtor with an amount.');
        return;
      }
      if (splitOverLimit) {
        setFormError('Debtor amounts exceed the sale total.');
        return;
      }
    }

    try {
      if (paymentMode === 'partial') {
        await recordSplitSale(userId, {
          activity_id: selectedProduct.activity_id,
          product_id: selectedProduct.id,
          sale_date: saleDate,
          total_quantity: quantityNum,
          unit_price: unitPriceNum,
          notes: notes || undefined,
          debtorSplits: splits,
        });
      } else {
        await recordSale(userId, {
          activity_id: selectedProduct.activity_id,
          product_id: selectedProduct.id,
          customer_id: paymentMode === 'credit' ? debtorId : undefined,
          sale_date: saleDate,
          quantity: quantityNum,
          unit_price: unitPriceNum,
          amount_paid: effectivePaid,
          notes: notes || undefined,
        });
      }
      setSelectedProductId(null);
      setQuantity('1');
      setUnitPrice('');
      setSplitRows([newSplitRow()]);
      setQuickAddError('');
      setPaymentMode('paid');
      setDebtorId(null);
      setNewDebtorName('');
      setNewDebtorPhone('');
      setAddingDebtor(false);
      setNotes('');
      setShowNotes(false);
      setFormSuccess('Sale recorded successfully.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record sale.');
    }
  }, [
    userId,
    selectedProduct,
    quantityNum,
    saleDate,
    effectivePaid,
    paymentMode,
    debtorId,
    unitPriceNum,
    notes,
    splitRows,
    splitOverLimit,
  ]);

  const handleCreateQuickDebtor = useCallback(async () => {
    const name = newDebtorName.trim();
    if (!name) {
      setQuickAddError('Debtor name is required.');
      return;
    }
    setQuickAddError('');
    try {
      const customer = await createCustomer(userId, { name, phone: newDebtorPhone || undefined });
      if (paymentMode === 'partial') {
        setSplitRows((rows) => {
          const empty = rows.find((r) => !r.customer_id);
          return empty
            ? rows.map((r) => (r === empty ? { ...r, customer_id: customer.id } : r))
            : [...rows, { ...newSplitRow(), customer_id: customer.id }];
        });
      } else {
        setDebtorId(customer.id);
      }
      setNewDebtorName('');
      setNewDebtorPhone('');
      setAddingDebtor(false);
    } catch (err) {
      setQuickAddError(err instanceof Error ? err.message : 'Failed to add debtor.');
    }
  }, [userId, newDebtorName, newDebtorPhone, paymentMode]);

  const handleDeleteSale = useCallback(
    async (id: string) => {
      setDeleteConfirmId(id);
    },
    [],
  );

  const handleConfirmDelete = useCallback(async () => {
    if (!deleteConfirmId) return;
    try {
      await softDeleteSale(deleteConfirmId);
      setDeleteConfirmId(null);
      setFormSuccess('Sale removed.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to remove sale.');
      setDeleteConfirmId(null);
    }
  }, [deleteConfirmId]);

  const statusLabel = (status: Sale['payment_status']) => {
    if (status === 'paid') return 'Paid';
    if (status === 'partial') return 'Partial';
    return 'Unpaid';
  };

  const statusClasses = (status: Sale['payment_status']) => {
    if (status === 'paid')
      return 'rounded-xl border border-emerald-300/40 bg-emerald-500/20 px-2.5 py-0.5 text-xs font-extrabold text-emerald-200';
    if (status === 'partial')
      return 'rounded-xl border border-amber-300/40 bg-amber-500/20 px-2.5 py-0.5 text-xs font-extrabold text-amber-200';
    return 'rounded-xl border border-rose-300/40 bg-rose-500/20 px-2.5 py-0.5 text-xs font-extrabold text-rose-200';
  };

  const modeLabel = (mode: PaymentMode) => {
    if (mode === 'paid') return 'Paid (Cash)';
    if (mode === 'credit') return 'Credit (Debtor)';
    return 'Split / Partial';
  };

  const modeClasses = (mode: PaymentMode) => {
    const active =
      'rounded-xl border border-emerald-300/45 bg-emerald-500/20 text-emerald-100 shadow-xs';
    const inactive =
      'rounded-xl border border-white/15 bg-white/[0.06] text-slate-200/90 hover:bg-white/[0.1]';
    return paymentMode === mode ? active : inactive;
  };

  const debtorOptions = (customers ?? []).map((customer) => (
    <option key={customer.id} value={customer.id}>
      {customer.name}
      {customer.phone ? ` · ${customer.phone}` : ''}
    </option>
  ));

  const quickAddBox = addingDebtor ? (
    <div className="mt-2 grid grid-cols-2 gap-2 rounded-xl border border-white/15 bg-white/[0.04] p-2.5">
      {quickAddError && (
        <div role="alert" className="col-span-2 rounded-xl border border-rose-400/55 bg-rose-950/70 px-3 py-2 text-xs font-semibold text-rose-100">
          {quickAddError}
        </div>
      )}
      <input
        type="text"
        value={newDebtorName}
        onChange={(e) => setNewDebtorName(e.target.value)}
        placeholder="Name"
        aria-label="New debtor name"
        className="min-h-11 rounded-xl border border-white/20 bg-white/[0.05] px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-emerald-300/70"
      />
      <input
        type="tel"
        value={newDebtorPhone}
        onChange={(e) => setNewDebtorPhone(e.target.value)}
        placeholder="Phone (optional)"
        aria-label="New debtor phone"
        className="min-h-11 rounded-xl border border-white/20 bg-white/[0.05] px-3 py-1.5 text-sm text-slate-100 focus:outline-none focus:border-emerald-300/70"
      />
      <button
        type="button"
        onClick={handleCreateQuickDebtor}
        className="min-h-11 cursor-pointer rounded-xl border border-emerald-300/45 bg-emerald-500/20 px-3 py-2 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
      >
        Create Debtor
      </button>
      <button
        type="button"
        onClick={() => {
          setAddingDebtor(false);
          setNewDebtorName('');
          setNewDebtorPhone('');
          setQuickAddError('');
        }}
        className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-3 py-2 text-xs font-bold text-slate-300/70 hover:bg-white/[0.1]"
      >
        Cancel
      </button>
    </div>
  ) : null;

  return (
    <div className="flex flex-col gap-3">
      {/* Quick Sale Entry Card */}
      <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
        <div className="mb-2.5 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ShoppingCart className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
            <h3 className="text-sm font-extrabold tracking-wide text-white uppercase">Quick Sale</h3>
          </div>
          <span className="ml-auto text-xs font-bold text-emerald-200">
            {formatCurrencyAmount(liveTotal, currency)}
          </span>
        </div>

        {formError && (
          <div className="mb-3 rounded-xl border border-rose-400/55 bg-rose-950/70 px-3.5 py-2 text-xs font-semibold text-rose-100">
            {formError}
          </div>
        )}
        {formSuccess && (
          <div className="mb-3 rounded-xl border border-emerald-300/55 bg-emerald-950/70 px-3.5 py-2 text-xs font-semibold text-emerald-100">
            {formSuccess}
          </div>
        )}

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <div className="col-span-1 sm:col-span-2">
            <label className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-200/80 uppercase mb-1.5">
              <Tag className="h-3 w-3 shrink-0 text-emerald-300/70" aria-hidden="true" />
              Product
            </label>
            <select
              value={selectedProductId ?? ''}
              onChange={(e) => setSelectedProductId(e.target.value || null)}
              className="w-full min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-3 py-2 text-sm font-semibold text-slate-100 focus:outline-none focus:border-emerald-300/70"
            >
              <option value="">Select a product</option>
              {groupedProducts.map((catEntry) => (
                <optgroup key={catEntry.category.id} label={catEntry.category.name}>
                  {catEntry.entries.map((entry) => (
                    entry.products.map((product) => (
                      <option
                        key={product.id}
                        value={product.id}
                      >
                        {entry.activityName} &mdash; {product.name} ({product.unit})
                      </option>
                    ))
                  ))}
                </optgroup>
              ))}
            </select>
            {selectedProduct && (
              <p className="mt-1.5 text-xs font-semibold text-emerald-200">
                Unit: {selectedProduct.unit} &middot; preset {formatCurrencyAmount(selectedProduct.default_unit_price, currency)}
              </p>
            )}
          </div>

          <div className="col-span-1 sm:col-span-1">
            <label className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-200/80 uppercase mb-1.5">
              <Calendar className="h-3 w-3 shrink-0 text-emerald-300/70" aria-hidden="true" />
              Date
            </label>
            <input
              type="date"
              value={saleDate}
              onChange={(e) => setSaleDate(e.target.value)}
              className="w-full min-h-10 rounded-xl border border-white/20 bg-white/[0.05] px-3 py-1.5 text-sm font-semibold text-slate-100 focus:outline-none focus:border-emerald-300/70"
            />
          </div>

          <div className="col-span-1 sm:col-span-1">
            <label className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-200/80 uppercase mb-1.5">
              <Calculator className="h-3 w-3 shrink-0 text-emerald-300/70" aria-hidden="true" />
              Quantity
            </label>
            <div className="flex items-center gap-2">
              <input
                type="number"
                min="0.01"
                step="0.01"
                value={quantity}
                onChange={(e) => setQuantity(e.target.value)}
                className="w-full min-h-10 rounded-xl border border-white/20 bg-white/[0.05] px-3 py-1.5 text-sm font-semibold text-slate-100 focus:outline-none focus:border-emerald-300/70"
              />
              <span className="text-xs font-bold text-slate-300/70">
                {selectedProduct ? selectedProduct.unit : 'units'}
              </span>
            </div>
            <p className="mt-1.5 text-xs font-bold tracking-wide text-slate-400 uppercase">
              Live total
            </p>
            <p className="mt-1.5 text-xl font-extrabold text-white">
              {formatCurrencyAmount(liveTotal, currency)}
            </p>
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-2.5">
          <div>
            <label className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-200/80 uppercase mb-1.5">
              <CreditCard className="h-3 w-3 shrink-0 text-emerald-300/70" aria-hidden="true" />
              Payment Mode
            </label>
            <div className="flex gap-2">
              {PAYMENT_MODES.map((mode) => (
                <button
                  key={mode}
                  type="button"
                  onClick={() => setPaymentMode(mode)}
                  aria-pressed={paymentMode === mode}
                  className={`flex-1 min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-bold transition-colors ${modeClasses(mode)}`}
                >
                  {modeLabel(mode)}
                </button>
              ))}
            </div>
          </div>

          {paymentMode === 'credit' && (
            <div>
              <label className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-200/80 uppercase mb-1.5">
                <Users className="h-3 w-3 shrink-0 text-emerald-300/70" aria-hidden="true" />
                Debtor
              </label>
              <select
                value={debtorId ?? ''}
                onChange={(e) => setDebtorId(e.target.value || null)}
                aria-label="Debtor"
                className="w-full min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-3 py-2 text-sm font-semibold text-slate-100 focus:outline-none focus:border-emerald-300/70"
              >
                <option value="">Select debtor</option>
                {debtorOptions}
              </select>
              {!addingDebtor && (
                <button
                  type="button"
                  onClick={() => setAddingDebtor(true)}
                  className="mt-2 inline-flex w-full min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-emerald-300/50 bg-emerald-500/10 px-3 py-2 text-xs font-extrabold text-emerald-200 transition-colors hover:bg-emerald-500/20"
                >
                  <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                  Quick Add Debtor
                </button>
              )}
              {quickAddBox}
            </div>
          )}

          {paymentMode === 'partial' && (
            <div className="flex flex-col gap-2">
              <label className="flex items-center gap-2 text-xs font-bold tracking-wide text-slate-200/80 uppercase">
                <Users className="h-3 w-3 shrink-0 text-emerald-300/70" aria-hidden="true" />
                Debtors
              </label>
              {splitRows.map((row, index) => (
                <div key={row.key} className="flex items-center gap-2">
                  <select
                    value={row.customer_id}
                    onChange={(e) => updateSplitRow(row.key, { customer_id: e.target.value })}
                    aria-label={`Debtor ${index + 1}`}
                    className="min-w-0 flex-1 min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-3 py-2 text-sm font-semibold text-slate-100 focus:outline-none focus:border-emerald-300/70"
                  >
                    <option value="">Select debtor</option>
                    {debtorOptions}
                  </select>
                  <input
                    type="number"
                    inputMode="decimal"
                    min="0"
                    step="0.01"
                    value={row.amount}
                    onChange={(e) => updateSplitRow(row.key, { amount: e.target.value })}
                    placeholder={`Amount Owed (${currency})`}
                    aria-label={`Amount owed by debtor ${index + 1}`}
                    className="w-32 min-h-11 rounded-xl border border-white/20 bg-white/[0.05] px-3 py-2 text-sm font-semibold text-slate-100 focus:outline-none focus:border-emerald-300/70"
                  />
                  <button
                    type="button"
                    onClick={() => removeSplitRow(row.key)}
                    aria-label={`Remove debtor ${index + 1}`}
                    className="inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-rose-300/40 bg-rose-500/10 text-rose-200 transition-colors hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={addSplitRow}
                  className="inline-flex flex-1 min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-dashed border-emerald-300/50 bg-emerald-500/10 px-3 py-2 text-xs font-extrabold text-emerald-200 transition-colors hover:bg-emerald-500/20"
                >
                  <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                  Add Another Debtor
                </button>
                <button
                  type="button"
                  onClick={() => setAddingDebtor((v) => !v)}
                  aria-expanded={addingDebtor}
                  className="inline-flex flex-1 min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.06] px-3 py-2 text-xs font-extrabold text-slate-100 transition-colors hover:bg-white/[0.1]"
                >
                  <Plus className="h-3 w-3 shrink-0" aria-hidden="true" />
                  New Debtor
                </button>
              </div>
              {quickAddBox}

              <div
                className="rounded-xl border border-white/15 bg-white/[0.05] p-3 text-xs font-semibold text-slate-200"
                aria-live="polite"
              >
                <div className="flex justify-between gap-2">
                  <span>Total Sale:</span>
                  <span className="font-extrabold text-white">
                    {formatCurrencyAmount(liveTotal, currency)} ({quantityNum} {selectedProduct ? selectedProduct.unit : 'units'})
                  </span>
                </div>
                <div className="mt-1 flex justify-between gap-2">
                  <span>
                    Debtors Total ({splitDebtorCount} {splitDebtorCount === 1 ? 'debtor' : 'debtors'}):
                  </span>
                  <span className="font-extrabold text-amber-200">
                    {formatCurrencyAmount(splitDebtTotal, currency)}
                  </span>
                </div>
                <div className="mt-1 flex justify-between gap-2">
                  <span>Cash Collected (Auto):</span>
                  <span className="font-extrabold text-emerald-200">
                    {formatCurrencyAmount(splitOverLimit ? 0 : splitCash, currency)}
                  </span>
                </div>
              </div>
              {splitOverLimit && (
                <div role="alert" className="rounded-xl border border-rose-400/55 bg-rose-950/70 px-3.5 py-2 text-xs font-semibold text-rose-100">
                  Debtor amounts ({formatCurrencyAmount(splitDebtTotal, currency)}) exceed the sale total ({formatCurrencyAmount(liveTotal, currency)}).
                </div>
              )}
            </div>
          )}

          <div>
            <button
              type="button"
              onClick={() => {
                setShowNotes(!showNotes);
                if (showNotes) setNotes('');
              }}
              className="inline-flex min-h-11 items-center gap-2 text-xs font-bold tracking-wide text-slate-200/80 uppercase hover:text-white transition-colors"
              aria-expanded={showNotes}
              aria-controls="sale-notes-textarea"
            >
              <span className="inline-flex h-5 w-5 items-center justify-center rounded-lg border border-white/20 bg-white/[0.06] text-[10px] text-emerald-300">
                {showNotes ? '−' : '+'}
              </span>
              <span>{showNotes ? 'Hide notes' : 'Add notes'}</span>
            </button>
            {showNotes && (
              <textarea
                id="sale-notes-textarea"
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Optional notes or batch details..."
                rows={2}
                className="w-full rounded-xl border border-white/20 bg-white/[0.05] p-2.5 text-xs text-slate-100 placeholder-slate-400 focus:border-emerald-300/70 focus:outline-none"
              />
            )}
          </div>

          <button
            type="button"
            onClick={handleRecordSale}
            disabled={!selectedProduct || quantityNum <= 0 || !saleDate || splitOverLimit}
            className="inline-flex w-full min-h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-300/60 bg-emerald-500 px-4 py-3 text-sm font-extrabold text-emerald-950 transition-colors hover:bg-emerald-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-200 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-5 w-5 shrink-0" aria-hidden="true" />
            Record Sale
          </button>
        </div>
      </Glass>

      {/* Live Summary Strip */}
      <Glass variant="regular" className="rounded-2xl p-3.5 sm:p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-2.5">
          <h3 className="text-sm font-extrabold tracking-wide text-white uppercase">
            Live Summary
          </h3>
          <div className="flex gap-1.5">
            {DATE_FILTERS.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setDateFilter(key);
                  if (key === 'custom') {
                    setCustomStart(today);
                    setCustomEnd(today);
                  }
                }}
                className={`min-h-9 cursor-pointer rounded-xl border px-2.5 py-1 text-[10px] font-bold transition-colors ${
                  dateFilter === key
                    ? 'border-emerald-300/45 bg-emerald-500/20 text-white'
                    : 'border-white/15 bg-white/[0.06] text-slate-200/90 hover:bg-white/[0.1]'
                }`}
              >
                {key === 'today' ? 'Today' : key === 'week' ? 'This Week' : key === 'month' ? 'This Month' : 'Custom'}
              </button>
            ))}
            {dateFilter === 'custom' && (
              <>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="min-h-9 rounded-xl border border-white/20 bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold text-slate-100 focus:outline-none focus:border-emerald-300/70"
                />
                <span className="text-[10px] font-bold text-slate-400/60 mx-1">to</span>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="min-h-9 rounded-xl border border-white/20 bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold text-slate-100 focus:outline-none focus:border-emerald-300/70"
                />
              </>
            )}
          </div>
          <select
            value={categoryFilter ?? ''}
            onChange={(e) => setCategoryFilter(e.target.value || null)}
            className="min-h-9 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold text-slate-100 focus:outline-none focus:border-emerald-300/70"
          >
            <option value="">All Categories</option>
            {(categories ?? []).map((category) => (
              <option key={category.id} value={category.id}>
                {category.name}
              </option>
            ))}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
          <div className="rounded-xl border border-white/15 bg-white/[0.06] p-3">
            <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase">Total Sales Value</p>
            <p className="mt-1 text-2xl font-extrabold text-white">
              {formatCurrencyAmount(totalSalesValue, currency)}
            </p>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/[0.06] p-3">
            <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase">Available Cash (Collected)</p>
            <p className="mt-1 text-2xl font-extrabold text-emerald-200">
              {formatCurrencyAmount(collectedCash, currency)}
            </p>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/[0.06] p-3">
            <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase">Owed by Debtors</p>
            <p className="mt-1 text-2xl font-extrabold text-rose-200">
              {formatCurrencyAmount(owedByDebtors, currency)}
            </p>
          </div>
          <div className="rounded-xl border border-white/15 bg-white/[0.06] p-3">
            <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase">Total Quantity Sold</p>
            <p className="mt-1 text-2xl font-extrabold text-white">{totalQuantity}</p>
          </div>
        </div>

        {quantityByProduct.length > 0 && (
          <div className="mt-3">
            <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase mb-2">
              Quantity Sold per Product
            </p>
            <ul className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {quantityByProduct.slice(0, 6).map((item) => (
                <li
                  key={item.name}
                  className="rounded-xl border border-white/15 bg-white/[0.05] px-3 py-2 text-sm"
                >
                  <p className="text-xs font-bold text-slate-100">{item.name}</p>
                  <p className="mt-0.5 text-[11px] font-extrabold text-emerald-200">
                    {item.qty}{item.qty === 1 ? '' : 's'} {item.unit}
                  </p>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Glass>

      {/* Date-Ordered Sales Ledger */}
      <Glass variant="regular" className="rounded-2xl p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-3 mb-2.5">
          <div className="flex items-center gap-2">
            <LayoutList className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
            <h3 className="text-sm font-extrabold tracking-wide text-white uppercase">
              Sales Ledger
            </h3>
          </div>
          <span className="text-xs font-bold text-slate-300/70">
            {filteredSales.length} sale{filteredSales.length === 1 ? '' : 's'}
          </span>
        </div>

        {filteredSales.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-white/25 bg-white/[0.06] p-8 text-center text-sm font-semibold text-slate-200">
            No sales in the selected period.
          </div>
        ) : (
          <ul className="divide-y divide-white/10">
            {filteredSales
              .slice()
              .sort(
                (a, b) =>
                  b.sale_date.localeCompare(a.sale_date) ||
                  b.created_at.localeCompare(a.created_at),
              )
              .map((sale) => {
                const product = productById.get(sale.product_id!);
                const customer = sale.customer_id ? customerById.get(sale.customer_id) : null;
                const balance = saleBalance(sale);
                return (
                  <li key={sale.id} className="pt-2.5 pb-2.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
                    <div className="flex flex-col sm:flex-col gap-1 min-w-0">
                      <div className="flex items-center gap-2">
                        <p className="text-xs font-bold text-slate-300 truncate">
                          {product ? product.name : 'Product'}
                        </p>
                        {customer && (
                          <span className="shrink-0 rounded-lg border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold text-slate-100">
                            debtor
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 text-[11px] font-semibold text-white">
                        {sale.quantity} {product?.unit ?? 'units'} &times;
                        {formatCurrencyAmount(sale.unit_price, currency)}
                      </p>
                      <p className="text-[11px] font-bold text-slate-400/70">
                        {sale.sale_date}
                        {customer ? ` &middot; ${customer.name}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-col sm:flex-col items-end sm:items-end gap-1">
                      <p className="text-xs font-extrabold text-white">
                        {formatCurrencyAmount(sale.total_amount, currency)}
                      </p>
                      <span className={statusClasses(sale.payment_status)}>
                        {statusLabel(sale.payment_status)}
                      </span>
                      {balance > 0 && sale.payment_status !== 'paid' && (
                        <p className="mt-0.5 text-[10px] font-bold text-rose-200">
                          Balance {formatCurrencyAmount(balance, currency)}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 sm:shrink-0">
                      {sale.payment_status !== 'paid' && (
                        <button
                          type="button"
                          onClick={() => {
                            void markSaleFullyPaid(userId, sale.id)
                              .then(() => setFormSuccess('Sale marked fully paid.'))
                              .catch((err) =>
                                setFormError(err instanceof Error ? err.message : 'Failed to settle sale.'),
                              );
                          }}
                          className="min-h-10 cursor-pointer rounded-xl border border-emerald-300/45 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
                          aria-label={`Mark sale ${sale.id} fully paid`}
                        >
                          Settle
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => handleDeleteSale(sale.id)}
                        className="min-h-10 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold text-slate-300/70 transition-colors hover:bg-white/[0.1] hover:text-white"
                        aria-label={`Delete sale ${sale.id}`}
                      >
                        <Trash2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                      </button>
                    </div>
                  </li>
                );
              })}
          </ul>
        )}

        {deleteConfirmId && (
          <div className="mt-2.5 rounded-xl border border-rose-400/55 bg-rose-950/70 px-3.5 py-2 text-xs font-semibold text-rose-100">
            Sale marked for removal. Confirm below.
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={handleConfirmDelete}
                className="min-h-9 cursor-pointer rounded-xl border border-rose-400/60 bg-rose-500/20 px-3 py-1 text-[10px] font-extrabold text-rose-100 transition-colors hover:bg-rose-500/30"
              >
                Confirm Remove
              </button>
              <button
                type="button"
                onClick={() => setDeleteConfirmId(null)}
                className="min-h-9 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-3 py-1 text-[10px] font-bold text-slate-300/70 hover:bg-white/[0.1]"
              >
                Cancel
              </button>
            </div>
          </div>
        )}
      </Glass>
    </div>
  );
}

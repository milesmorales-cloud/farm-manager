import { Glass } from 'glisse';
import {
  Check,
  Copy,
  Share2,
  Users,
  Wallet,
} from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../lib/db';
import type { Customer, Sale } from '../lib/db';
import {
  approveDebtPayment,
  markSaleFullyPaid,
} from '../lib/salesActions';
import { formatCurrencyAmount } from '../lib/farmActions';

interface DebtorsViewProps {
  userId: string;
  currency: string;
}

export default function DebtorsView({ userId, currency }: DebtorsViewProps) {
  const today = new Date().toISOString().slice(0, 10);

  const profile = useLiveQuery(() => db.profiles.get(userId), [userId]);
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

  const customerById = useMemo(
    () => new Map((customers ?? []).map((c) => [c.id, c])),
    [customers],
  );
  const productById = useMemo(
    () => new Map((products ?? []).map((p) => [p.id, p])),
    [products],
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

  const debtorEntries = useMemo(() => {
    const map = new Map<
      string,
      { customer: Customer; items: Array<{ sale: Sale; balance: number }> }
    >();
    for (const sale of sales ?? []) {
      if (sale.payment_status === 'paid') continue;
      const balance = saleBalance(sale);
      if (balance <= 0) continue;
      const customer = sale.customer_id ? customerById.get(sale.customer_id) : undefined;
      if (!customer) continue;
      let entry = map.get(customer.id);
      if (!entry) {
        entry = { customer, items: [] };
        map.set(customer.id, entry);
      }
      entry.items.push({ sale, balance });
    }
    return Array.from(map.values()).sort(
      (a, b) =>
        b.items.reduce((sum, i) => sum + i.balance, 0) -
        a.items.reduce((sum, i) => sum + i.balance, 0),
    );
    }, [sales, customerById, saleBalance]);

  const totalOutstanding = useMemo(
    () =>
      debtorEntries.reduce(
        (sum, entry) => sum + entry.items.reduce((s, i) => s + i.balance, 0),
        0,
      ),
    [debtorEntries],
  );

  const customersWithPayments = useMemo(
    () => new Set((debtPayments ?? []).map((p) => p.customer_id).filter(Boolean)),
    [debtPayments],
  );
  const settledCustomers = useMemo(
    () =>
      (customers ?? []).filter(
        (c) => customersWithPayments.has(c.id) && !debtorEntries.some((e) => e.customer.id === c.id),
      ),
    [customers, customersWithPayments, debtorEntries],
  );

  // ---- Form state ----
  const [showSettled, setShowSettled] = useState(false);
  const [partialSaleId, setPartialSaleId] = useState<string | null>(null);
  const [partialAmount, setPartialAmount] = useState('');
  const [partialNotes, setPartialNotes] = useState('');
  const [shareKind, setShareKind] = useState<'debtor' | 'sale' | null>(null);
  const [shareCustomerId, setShareCustomerId] = useState<string | null>(null);
  const [shareSaleId, setShareSaleId] = useState<string | null>(null);
  const [formError, setFormError] = useState('');
  const [formSuccess, setFormSuccess] = useState('');
  const [copyConfirm, setCopyConfirm] = useState<string | null>(null);

  const farmName = profile?.farm_name || 'My Farm';

  const handleApproveFullSale = useCallback(
    async (saleId: string) => {
      setFormError('');
      try {
        await markSaleFullyPaid(userId, saleId);
        setFormSuccess('Sale marked fully paid.');
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Failed to mark sale fully paid.');
      }
    },
    [userId],
  );

  const handleSettleAllDebtor = useCallback(
    async (customerId: string) => {
      setFormError('');
      const entries = debtorEntries.find((e) => e.customer.id === customerId);
      if (!entries) return;
      try {
        await Promise.all(
          entries.items.map(({ sale }) => markSaleFullyPaid(userId, sale.id)),
        );
        setFormSuccess(`${entries.customer.name}'s debts settled.`);
      } catch (err) {
        setFormError(err instanceof Error ? err.message : 'Failed to settle debts.');
      }
    },
    [userId, debtorEntries],
  );

  const handleRecordPartial = useCallback(async () => {
    setFormError('');
    if (!partialSaleId) return;
    const amount = Number(partialAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError('Enter a valid payment amount.');
      return;
    }
    const sale = (sales ?? []).find((s) => s.id === partialSaleId);
    if (!sale) return;
    const balance = saleBalance(sale);
    if (amount > balance) {
      setFormError('Payment amount exceeds the remaining balance.');
      return;
    }
    try {
      await approveDebtPayment(userId, {
        customer_id: sale.customer_id!,
        sale_id: partialSaleId,
        amount,
        payment_date: today,
        notes: partialNotes || undefined,
      });
      setPartialSaleId(null);
      setPartialAmount('');
      setPartialNotes('');
      setFormSuccess('Partial payment recorded.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Failed to record payment.');
    }
  }, [userId, partialSaleId, partialAmount, partialNotes, sales, saleBalance, today]);

  const handleShare = useCallback(async (kind: 'debtor' | 'sale', id: string) => {
    setShareKind(kind);
    setShareCustomerId(kind === 'debtor' ? id : null);
    setShareSaleId(kind === 'sale' ? id : null);
  }, []);

  const shareText = useMemo(() => {
    if (shareKind === 'debtor' && shareCustomerId) {
      const entry = debtorEntries.find((e) => e.customer.id === shareCustomerId);
      const customer = entry?.customer;
      if (!customer) return '';
      const balance = entry.items.reduce((s, i) => s + i.balance, 0);
      const lines = entry.items.map(
        ({ sale, balance: b }) => {
          const product = productById.get(sale.product_id!);
          return `- ${sale.sale_date} ${product?.name ?? 'Item'} x${sale.quantity} — ${formatCurrencyAmount(b, currency)}`;
        },
      );
      return (
        `Hello ${customer.name},\n\n` +
        `You have an outstanding balance of ${formatCurrencyAmount(balance, currency)} with ${farmName}.\n\n` +
        `Unpaid items:\n${lines.join('\n')}\n\n` +
        `Please clear your balance at your earliest convenience.\n\nThank you,\n${farmName}`
      );
    }
    if (shareKind === 'sale' && shareSaleId) {
      const sale = (sales ?? []).find((s) => s.id === shareSaleId);
      const customer = sale?.customer_id ? customerById.get(sale.customer_id) : null;
      const product = sale ? productById.get(sale.product_id!) : null;
      const balance = sale ? saleBalance(sale) : 0;
      if (!sale || !customer) return '';
      return (
        `Hello ${customer.name},\n\n` +
        `You have an outstanding balance of ${formatCurrencyAmount(balance, currency)} on ${sale.sale_date} for ${product?.name ?? 'an item'} (x${sale.quantity}) with ${farmName}.\n\n` +
        `Please clear this balance at your earliest convenience.\n\nThank you,\n${farmName}`
      );
    }
    return '';
  }, [shareKind, shareCustomerId, shareSaleId, debtorEntries, customerById, productById, sales, saleBalance, currency, farmName]);

  const handleCopyShare = useCallback(() => {
    if (!shareText) return;
    void navigator.clipboard
      .writeText(shareText)
      .then(() => {
        setCopyConfirm('Copied to clipboard');
        setTimeout(() => setCopyConfirm(null), 1500);
      })
      .catch(() => {
        setFormError('Unable to copy. Share manually.');
      });
  }, [shareText]);

  const handleShareBalance = useCallback(() => {
    if (!shareText) return;
    if (typeof navigator !== 'undefined' && navigator.share) {
      void navigator
        .share({
          title: 'Outstanding Balance',
          text: shareText,
        })
        .catch(() => {
          handleCopyShare();
        });
    } else {
      handleCopyShare();
    }
  }, [shareText, handleCopyShare]);

  const statusPill = (status: Sale['payment_status']) => {
    if (status === 'paid')
      return 'rounded-xl border border-emerald-300/40 bg-emerald-500/20 px-2.5 py-0.5 text-xs font-extrabold text-emerald-200';
    if (status === 'partial')
      return 'rounded-xl border border-amber-300/40 bg-amber-500/20 px-2.5 py-0.5 text-xs font-extrabold text-amber-200';
    return 'rounded-xl border border-rose-300/40 bg-rose-500/20 px-2.5 py-0.5 text-xs font-extrabold text-rose-200';
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Outstanding Debt Banner */}
      <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Wallet className="h-6 w-6 shrink-0 text-rose-200" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-extrabold tracking-wide text-white uppercase">
                Total Outstanding Debt
              </h2>
              <p className="mt-0.5 text-xs text-slate-300/70">
                Across active debtors with unpaid or partial sales
              </p>
            </div>
          </div>
          <div className="text-right">
            <p className="text-3xl font-extrabold text-rose-200">
              {formatCurrencyAmount(totalOutstanding, currency)}
            </p>
            <p className="text-[10px] font-bold text-slate-300/70 uppercase">
              {debtorEntries.length} debtor{debtorEntries.length === 1 ? '' : 's'} owe money
            </p>
          </div>
        </div>
      </Glass>

      {formError && (
        <div className="rounded-xl border border-rose-400/55 bg-rose-950/70 px-3.5 py-2 text-xs font-semibold text-rose-100">
          {formError}
        </div>
      )}
      {formSuccess && (
        <div className="rounded-xl border border-emerald-300/55 bg-emerald-950/70 px-3.5 py-2 text-xs font-semibold text-emerald-100">
          {formSuccess}
        </div>
      )}

      {/* Active Debtors List */}
      <Glass variant="regular" className="rounded-2xl p-3.5 sm:p-4">
        <div className="flex items-center justify-between gap-3 mb-2.5">
          <div className="flex items-center gap-2">
            <Users className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
            <h3 className="text-sm font-extrabold tracking-wide text-white uppercase">
              Active Debtors
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setShowSettled(!showSettled)}
            className="min-h-10 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-3 py-1.5 text-[10px] font-bold text-slate-300/70 transition-colors hover:bg-white/[0.1]"
          >
            {showSettled ? 'Hide Settled' : 'Show Settled Payments'}
          </button>
        </div>

        <div className="space-y-2.5">
          {debtorEntries.length === 0 && !showSettled ? (
            <div className="rounded-xl border border-dashed border-white/25 bg-white/[0.06] p-6 text-center text-sm font-semibold text-slate-200">
              No outstanding debts. All customers are settled up.
            </div>
          ) : (
            <>
              {debtorEntries.map((entry) => {
                const { customer, items } = entry;
                const balance = items.reduce((sum, i) => sum + i.balance, 0);
                return (
                  <div
                    key={customer.id}
                    className="rounded-2xl border border-white/15 bg-white/[0.08] p-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-3">
                      <div className="flex flex-col sm:flex-col gap-1">
                        <div className="flex items-center gap-2">
                          <p className="text-sm font-extrabold text-white truncate">
                            {customer.name}
                          </p>
                          {customer.phone && (
                            <span className="shrink-0 rounded-lg border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[10px] font-bold text-slate-100">
                              {customer.phone}
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 text-[10px] font-bold text-slate-400/70">
                          Customer since {customer.created_at.slice(0, 10)}
                        </p>
                      </div>
                      <div className="text-right">
                        <p className="text-sm font-extrabold text-rose-200">
                          {formatCurrencyAmount(balance, currency)}
                        </p>
                        <p className="text-[10px] font-bold text-slate-300/70 uppercase">
                          outstanding
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      {items.map(({ sale, balance: itemBalance }) => {
                        const product = productById.get(sale.product_id!);
                        return (
                          <div
                            key={sale.id}
                            className="rounded-xl border border-white/10 bg-white/[0.08] p-3"
                          >
                            <div className="flex items-center justify-between gap-2 mb-1">
                              <div className="flex items-center gap-1.5">
                                <p className="text-xs font-bold text-slate-100 truncate">
                                  {product?.name ?? 'Item'}
                                </p>
                                <span className={statusPill(sale.payment_status)}>
                                  {sale.payment_status === 'paid'
                                    ? 'Paid'
                                    : sale.payment_status === 'partial'
                                      ? 'Partial'
                                      : 'Unpaid'}
                                </span>
                              </div>
                              <p className="text-xs font-extrabold text-white">
                                {formatCurrencyAmount(itemBalance, currency)}
                              </p>
                            </div>
                            <p className="text-[10px] font-bold text-slate-400/70">
                              {sale.sale_date} &middot; x{sale.quantity} {product?.unit ?? 'units'}
                              {product ? ` @ ${formatCurrencyAmount(sale.unit_price, currency)}` : ''}
                            </p>
                            <div className="mt-2 flex flex-wrap gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleApproveFullSale(sale.id)}
                                className="min-h-10 cursor-pointer rounded-xl border border-emerald-300/45 bg-emerald-500/20 px-2.5 py-1 text-[10px] font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
                                aria-label={`Approve full payment for sale ${sale.id}`}
                              >
                                Approve Full
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setPartialSaleId(sale.id);
                                  setPartialAmount('');
                                  setPartialNotes('');
                                }}
                                className="min-h-10 cursor-pointer rounded-xl border border-amber-300/45 bg-amber-500/20 px-2.5 py-1 text-[10px] font-extrabold text-amber-100 transition-colors hover:bg-amber-500/30"
                                aria-label={`Record partial payment for sale ${sale.id}`}
                              >
                                Partial Payment
                              </button>
                              <button
                                type="button"
                                onClick={() => handleShare('sale', sale.id)}
                                className="min-h-10 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold text-slate-300/70 transition-colors hover:bg-white/[0.1]"
                              >
                                <Share2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="mt-3 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleSettleAllDebtor(customer.id)}
                        className="flex-1 min-h-10 cursor-pointer rounded-xl border border-emerald-300/45 bg-emerald-500/20 px-3 py-1.5 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
                      >
                        <Check className="h-3 w-3 shrink-0 mr-1" aria-hidden="true" />
                        Settle All Balance
                      </button>
                      <button
                        type="button"
                        onClick={() => handleShare('debtor', customer.id)}
                        className="min-h-10 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-3 py-1.5 text-[10px] font-bold text-slate-300/70 transition-colors hover:bg-white/[0.1]"
                      >
                        <Share2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span className="hidden sm:inline">Share Balance</span>
                      </button>
                    </div>

                    {/* Per-sale partial payment inline form */}
                    {partialSaleId && items.some((i) => i.sale.id === partialSaleId) && (
                      <div className="mt-3 rounded-xl border border-amber-300/40 bg-amber-950/60 p-3">
                        <p className="text-xs font-bold text-amber-100 uppercase mb-2">
                          Record Partial Payment
                        </p>
                        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            value={partialAmount}
                            onChange={(e) => setPartialAmount(e.target.value)}
                            placeholder="Amount (TZS)"
                            className="min-h-10 rounded-xl border border-white/20 bg-white/[0.05] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-300/70"
                          />
                          <input
                            type="text"
                            value={partialNotes}
                            onChange={(e) => setPartialNotes(e.target.value)}
                            placeholder="Notes (optional)"
                            className="min-h-10 rounded-xl border border-white/20 bg-white/[0.05] px-3 py-2 text-sm text-slate-100 focus:outline-none focus:border-emerald-300/70"
                          />
                          <button
                            type="button"
                            onClick={handleRecordPartial}
                            className="min-h-10 cursor-pointer rounded-xl border border-emerald-300/45 bg-emerald-500/20 px-3 py-2 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
                          >
                            Record
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setPartialSaleId(null);
                              setPartialAmount('');
                              setPartialNotes('');
                            }}
                            className="min-h-10 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-3 py-2 text-xs font-bold text-slate-300/70 hover:bg-white/[0.1]"
                          >
                            Cancel
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}

              {showSettled && settledCustomers.length > 0 && (
                <>
                  <h3 className="mt-6 mb-2 text-xs font-extrabold tracking-wide text-slate-300/70 uppercase">
                    Recently Settled
                  </h3>
                  <ul className="space-y-2">
                    {settledCustomers.map((customer) => (
                      <li key={customer.id} className="rounded-xl border border-white/10 bg-white/[0.04] p-3">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="text-sm font-bold text-slate-100">{customer.name}</p>
                            {customer.phone && (
                              <p className="text-[10px] text-slate-400/70">{customer.phone}</p>
                            )}
                          </div>
                          <span className="rounded-xl border border-emerald-300/40 bg-emerald-500/20 px-2.5 py-0.5 text-[10px] font-extrabold text-emerald-200">
                            Settled
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {showSettled && settledCustomers.length === 0 && (
                <p className="mt-2 text-[11px] text-slate-400/70 italic">
                  No settled payments yet.
                </p>
              )}
            </>
          )}
        </div>
      </Glass>

      {/* Share compose overlay */}
      {shareText && (
        <Glass variant="regular" className="rounded-2xl p-3.5 sm:p-4">
          <div className="flex items-center justify-between gap-3 mb-2.5">
            <h3 className="text-sm font-extrabold tracking-wide text-white uppercase">
              Share Balance
            </h3>
            <button
              type="button"
              onClick={() => {
                setShareKind(null);
                setShareCustomerId(null);
                setShareSaleId(null);
              }}
              className="min-h-9 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold text-slate-300/70 hover:bg-white/[0.1]"
            >
              Close
            </button>
          </div>
          <div className="rounded-xl border border-white/20 bg-white/[0.05] p-3">
            <p className="text-[11px] font-bold text-slate-300/70 mb-2">Message preview</p>
            <p className="text-sm text-slate-200 whitespace-pre-wrap break-words">{shareText}</p>
          </div>
          <div className="mt-3 flex gap-2.5">
            <button
              type="button"
              onClick={handleShareBalance}
              className="flex-1 min-h-11 cursor-pointer rounded-xl border border-emerald-300/45 bg-emerald-500/20 px-4 py-2 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
            >
              <Share2 className="h-4 w-4 shrink-0 mr-2" aria-hidden="true" />
              Share (WhatsApp / SMS)
            </button>
            <button
              type="button"
              onClick={handleCopyShare}
              className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.05] px-4 py-2 text-xs font-bold text-slate-300/70 transition-colors hover:bg-white/[0.1]"
            >
              {copyConfirm ? (
                <span className="text-emerald-200">{copyConfirm}</span>
              ) : (
                <>
                  <Copy className="h-3 w-3 shrink-0 mr-2" aria-hidden="true" />
                  Copy to Clipboard
                </>
              )}
            </button>
          </div>
        </Glass>
      )}
    </div>
  );
}

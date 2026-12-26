import { useLiveQuery } from 'dexie-react-hooks';
import { Glass } from 'glisse';
import {
  AlertOctagon,
  AlertTriangle,
  BellRing,
  Calendar,
  CheckCircle2,
  PiggyBank,
  Plus,
  Receipt,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import {
  db,
  type Activity,
  type Budget,
  type BudgetPeriodType,
  type Category,
  type Product,
} from '../lib/db';
import { DEFAULT_CURRENCY, formatCurrencyAmount } from '../lib/farmActions';
import { calculateLossEstimatedValue } from '../lib/lossValue';
import {
  createBudget,
  evaluateBudgetStatus,
  findMatchingActiveBudget,
  recordExpense,
  recordLoss,
  softDeleteBudget,
  softDeleteExpense,
  softDeleteLoss,
  type BudgetAlertStatus,
} from '../lib/opsActions';

type OpsSubTab = 'expenses' | 'budgets' | 'losses';
type BudgetScopeMode = 'category' | 'activity' | 'farm';

const LOSS_REASON_PRESETS = [
  'Spoiled milk',
  'Livestock mortality',
  'Pest / crop loss',
  'Broken eggs',
  'Weather damage',
] as const;

const PERIOD_TYPES: ReadonlyArray<{ value: BudgetPeriodType; label: string }> = [
  { value: 'monthly', label: 'Monthly' },
  { value: 'seasonal', label: 'Seasonal' },
  { value: 'custom', label: 'Custom' },
];

function getTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function getMonthDateWindow(): { start: string; end: string } {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth();
  const start = new Date(year, month, 1);
  const end = new Date(year, month + 1, 0);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: fmt(start), end: fmt(end) };
}

function getSeasonalDateWindow(): { start: string; end: string } {
  const now = new Date();
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 90);
  const fmt = (d: Date) =>
    `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return { start: fmt(now), end: fmt(end) };
}

export interface ExpensesViewProps {
  userId: string;
  currency?: string;
}

export default function ExpensesView({
  userId,
  currency = DEFAULT_CURRENCY,
}: ExpensesViewProps) {
  const today = useMemo(() => getTodayIso(), []);
  const defaultMonthWindow = useMemo(() => getMonthDateWindow(), []);
  const thisMonthStart = defaultMonthWindow.start;

  const [subTab, setSubTab] = useState<OpsSubTab>('expenses');
  const [overspendAlert, setOverspendAlert] = useState<BudgetAlertStatus | null>(null);
  const [feedbackError, setFeedbackError] = useState<string | null>(null);
  const [feedbackSuccess, setFeedbackSuccess] = useState<string | null>(null);
  const [notifPermission, setNotifPermission] = useState<string>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported',
  );

  // ---- Live queries ----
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

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );
  const activityById = useMemo(
    () => new Map(activities.map((a) => [a.id, a])),
    [activities],
  );
  const activityCategoryMap = useMemo(
    () => new Map(activities.map((a) => [a.id, a.category_id])),
    [activities],
  );
  const budgetById = useMemo(
    () => new Map(budgets.map((b) => [b.id, b])),
    [budgets],
  );

  const groupedActivities = useMemo(() => {
    const groups = new Map<string, { category: Category; items: Activity[] }>();
    for (const activity of activities) {
      const cat = categoryById.get(activity.category_id);
      if (!cat) continue;
      const existing = groups.get(cat.id) ?? { category: cat, items: [] };
      existing.items.push(activity);
      groups.set(cat.id, existing);
    }
    for (const group of groups.values()) {
      group.items.sort((a, b) => a.name.localeCompare(b.name));
    }
    return Array.from(groups.values()).sort((a, b) =>
      a.category.name.localeCompare(b.category.name),
    );
  }, [activities, categoryById]);

  // ---- Budget status evaluations ----
  const budgetEvaluations = useMemo(() => {
    return budgets
      .map((budget) => {
        const status = evaluateBudgetStatus(budget, expenses, activityCategoryMap);
        const isActive = budget.start_date <= today && today <= budget.end_date;
        return { budget, status, isActive };
      })
      .sort((a, b) => {
        if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
        const levelRank = { exceeded: 0, warning: 1, ok: 2 };
        if (levelRank[a.status.level] !== levelRank[b.status.level]) {
          return levelRank[a.status.level] - levelRank[b.status.level];
        }
        return b.budget.start_date.localeCompare(a.budget.start_date);
      });
  }, [budgets, expenses, activityCategoryMap, today]);

  const exceededActiveCount = useMemo(
    () =>
      budgetEvaluations.filter((entry) => entry.isActive && entry.status.level === 'exceeded')
        .length,
    [budgetEvaluations],
  );

  // ---- Expense form state ----
  const [expenseTitle, setExpenseTitle] = useState('');
  const [expenseAmount, setExpenseAmount] = useState('');
  const [expenseDate, setExpenseDate] = useState(today);
  const [expenseActivityId, setExpenseActivityId] = useState('');
  const [expenseBudgetChoice, setExpenseBudgetChoice] = useState<'auto' | 'none' | string>('auto');
  const [expenseNotes, setExpenseNotes] = useState('');
  const [savingExpense, setSavingExpense] = useState(false);
  const [expenseCategoryFilter, setExpenseCategoryFilter] = useState('');
  const [confirmDeleteExpenseId, setConfirmDeleteExpenseId] = useState<string | null>(null);

  const autoMatchedBudget = useMemo(() => {
    return findMatchingActiveBudget(
      budgets,
      expenseDate || today,
      expenseActivityId || null,
      activityCategoryMap,
    );
  }, [budgets, expenseDate, today, expenseActivityId, activityCategoryMap]);

  const autoMatchedStatus = useMemo(() => {
    if (!autoMatchedBudget) return null;
    return evaluateBudgetStatus(autoMatchedBudget, expenses, activityCategoryMap);
  }, [autoMatchedBudget, expenses, activityCategoryMap]);

  // ---- Budget form state ----
  const [budgetName, setBudgetName] = useState('');
  const [budgetPeriodType, setBudgetPeriodType] = useState<BudgetPeriodType>('monthly');
  const [budgetScopeMode, setBudgetScopeMode] = useState<BudgetScopeMode>('category');
  const [budgetCategoryId, setBudgetCategoryId] = useState('');
  const [budgetActivityId, setBudgetActivityId] = useState('');
  const [budgetStartDate, setBudgetStartDate] = useState(defaultMonthWindow.start);
  const [budgetEndDate, setBudgetEndDate] = useState(defaultMonthWindow.end);
  const [budgetLimit, setBudgetLimit] = useState('');
  const [budgetThreshold, setBudgetThreshold] = useState('80');
  const [savingBudget, setSavingBudget] = useState(false);
  const [confirmDeleteBudgetId, setConfirmDeleteBudgetId] = useState<string | null>(null);

  // ---- Loss form state ----
  const [lossReason, setLossReason] = useState('');
  const [lossActivityId, setLossActivityId] = useState('');
  const [lossProductId, setLossProductId] = useState('');
  const [lossProductExplicitNone, setLossProductExplicitNone] = useState(false);
  const [lossDate, setLossDate] = useState(today);
  const [lossQuantity, setLossQuantity] = useState('');
  const [lossEstimatedValue, setLossEstimatedValue] = useState('');
  const [lossNotes, setLossNotes] = useState('');
  const [savingLoss, setSavingLoss] = useState(false);
  const [confirmDeleteLossId, setConfirmDeleteLossId] = useState<string | null>(null);

  // ---- Derived ledgers & totals ----
  const sortedExpenses = useMemo(() => {
    return expenses
      .filter((expense) => {
        if (!expenseCategoryFilter) return true;
        if (expense.activity_id && activityCategoryMap.get(expense.activity_id) === expenseCategoryFilter) {
          return true;
        }
        if (expense.budget_id) {
          const linked = budgetById.get(expense.budget_id);
          if (linked?.category_id === expenseCategoryFilter) return true;
        }
        return false;
      })
      .sort(
        (a, b) =>
          b.expense_date.localeCompare(a.expense_date) ||
          b.created_at.localeCompare(a.created_at),
      );
  }, [expenses, expenseCategoryFilter, activityCategoryMap, budgetById]);

  const monthExpenseTotal = useMemo(
    () =>
      expenses.reduce(
        (sum, expense) => (expense.expense_date >= thisMonthStart ? sum + expense.amount : sum),
        0,
      ),
    [expenses, thisMonthStart],
  );

  const sortedLosses = useMemo(
    () =>
      [...losses].sort(
        (a, b) =>
          b.loss_date.localeCompare(a.loss_date) || b.created_at.localeCompare(a.created_at),
      ),
    [losses],
  );

  const monthLossValue = useMemo(
    () =>
      losses.reduce(
        (sum, loss) => (loss.loss_date >= thisMonthStart ? sum + loss.estimated_value : sum),
        0,
      ),
    [losses, thisMonthStart],
  );

  const totalLossValue = useMemo(
    () => losses.reduce((sum, loss) => sum + loss.estimated_value, 0),
    [losses],
  );

  const clearFeedback = () => {
    setFeedbackError(null);
    setFeedbackSuccess(null);
  };

  const handleRequestNotifications = async () => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const result = await Notification.requestPermission();
      setNotifPermission(result);
    } catch {
      // Ignore unsupported permission prompts
    }
  };

  const handlePeriodPreset = (period: BudgetPeriodType) => {
    setBudgetPeriodType(period);
    if (period === 'monthly') {
      const win = getMonthDateWindow();
      setBudgetStartDate(win.start);
      setBudgetEndDate(win.end);
    } else if (period === 'seasonal') {
      const win = getSeasonalDateWindow();
      setBudgetStartDate(win.start);
      setBudgetEndDate(win.end);
    }
  };

  const handleRecordExpense = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    clearFeedback();

    const parsedAmount = Number(expenseAmount);
    if (!expenseTitle.trim()) {
      setFeedbackError('Enter an expense description (e.g., Dairy feed, Vet visit).');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setFeedbackError('Enter a valid expense amount greater than zero.');
      return;
    }

    setSavingExpense(true);
    try {
      const explicitBudgetId =
        expenseBudgetChoice === 'auto'
          ? undefined
          : expenseBudgetChoice === 'none'
            ? null
            : expenseBudgetChoice;

      const { budgetAlert } = await recordExpense(userId, {
        activity_id: expenseActivityId || null,
        budget_id: explicitBudgetId,
        expense_date: expenseDate || today,
        title: expenseTitle,
        amount: parsedAmount,
        notes: expenseNotes || null,
      });

      setExpenseTitle('');
      setExpenseAmount('');
      setExpenseNotes('');
      setFeedbackSuccess('Expense logged locally.');

      if (budgetAlert && (budgetAlert.level === 'warning' || budgetAlert.level === 'exceeded')) {
        setOverspendAlert(budgetAlert);
      } else {
        setOverspendAlert(null);
      }
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Could not record expense.');
    } finally {
      setSavingExpense(false);
    }
  };

  const handleCreateBudget = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    clearFeedback();

    const limitAmount = Number(budgetLimit);
    const thresholdPct = Number(budgetThreshold || '80');

    if (!budgetName.trim()) {
      setFeedbackError('Enter a name for this budget.');
      return;
    }
    if (budgetScopeMode === 'category' && !budgetCategoryId) {
      setFeedbackError('Choose a category for this budget.');
      return;
    }
    if (budgetScopeMode === 'activity' && !budgetActivityId) {
      setFeedbackError('Choose an activity for this budget.');
      return;
    }
    if (!Number.isFinite(limitAmount) || limitAmount <= 0) {
      setFeedbackError('Budget limit must be greater than zero.');
      return;
    }

    setSavingBudget(true);
    try {
      await createBudget(userId, {
        name: budgetName,
        category_id: budgetScopeMode === 'category' ? budgetCategoryId : null,
        activity_id: budgetScopeMode === 'activity' ? budgetActivityId : null,
        period_type: budgetPeriodType,
        start_date: budgetStartDate,
        end_date: budgetEndDate,
        limit_amount: limitAmount,
        alert_threshold_pct: thresholdPct,
      });
      setBudgetName('');
      setBudgetLimit('');
      setBudgetThreshold('80');
      setFeedbackSuccess('Budget created.');
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Could not create budget.');
    } finally {
      setSavingBudget(false);
    }
  };

  const lossProducts = useMemo(
    () =>
      (lossActivityId ? products.filter((p) => p.activity_id === lossActivityId) : products)
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name)),
    [products, lossActivityId],
  );
  const selectedLossProduct: Product | null =
    lossProducts.find((p) => p.id === lossProductId) ?? null;

  const applyLossProduct = (product: Product | null, quantity: string) => {
    setLossProductId(product?.id ?? '');
    const computed = calculateLossEstimatedValue(quantity, product);
    if (computed !== null) setLossEstimatedValue(computed);
  };

  const handleLossActivityChange = (activityId: string) => {
    setLossActivityId(activityId);
    const candidates = activityId ? products.filter((p) => p.activity_id === activityId) : products;
    const current = candidates.find((p) => p.id === lossProductId) ?? null;
    if (current) return;
    if (activityId && candidates.length === 1 && !lossProductExplicitNone) {
      applyLossProduct(candidates[0], lossQuantity);
    } else {
      setLossProductId('');
    }
  };

  const handleLossProductChange = (productId: string) => {
    const product = lossProducts.find((p) => p.id === productId) ?? null;
    setLossProductExplicitNone(product === null);
    applyLossProduct(product, lossQuantity);
  };

  const handleLossQuantityChange = (quantity: string) => {
    setLossQuantity(quantity);
    const computed = calculateLossEstimatedValue(quantity, selectedLossProduct);
    if (computed !== null) setLossEstimatedValue(computed);
  };

  const handleRecordLoss = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    clearFeedback();

    if (!lossReason.trim()) {
      setFeedbackError('Enter what was lost (e.g., Spoiled milk, Pest damage).');
      return;
    }

    const parsedQty = lossQuantity.trim() ? Number(lossQuantity) : null;
    if (parsedQty !== null && (!Number.isFinite(parsedQty) || parsedQty <= 0)) {
      setFeedbackError('Quantity must be greater than zero if provided.');
      return;
    }

    const parsedValue = lossEstimatedValue.trim() ? Number(lossEstimatedValue) : 0;
    if (!Number.isFinite(parsedValue) || parsedValue < 0) {
      setFeedbackError('Estimated value must be a non-negative number.');
      return;
    }

    setSavingLoss(true);
    try {
      await recordLoss(userId, {
        activity_id: lossActivityId || null,
        loss_date: lossDate || today,
        reason: lossReason,
        quantity: parsedQty,
        estimated_value: parsedValue,
        notes: lossNotes || null,
      });
      setLossReason('');
      setLossQuantity('');
      setLossProductId('');
      setLossProductExplicitNone(false);
      setLossEstimatedValue('');
      setLossNotes('');
      setFeedbackSuccess('Loss recorded.');
    } catch (err) {
      setFeedbackError(err instanceof Error ? err.message : 'Could not record loss.');
    } finally {
      setSavingLoss(false);
    }
  };

  const describeBudgetScope = (budget: Budget): string => {
    if (budget.activity_id) {
      const activity = activityById.get(budget.activity_id);
      if (activity) {
        const category = categoryById.get(activity.category_id);
        return category ? `${category.name} · ${activity.name}` : activity.name;
      }
      return 'Activity budget';
    }
    if (budget.category_id) {
      return categoryById.get(budget.category_id)?.name ?? 'Category budget';
    }
    return 'Whole Farm';
  };

  return (
    <div className="flex flex-col gap-3">
      {/* Segmented Switcher */}
      <Glass variant="regular" className="rounded-3xl p-2">
        <div role="tablist" aria-label="Operations sections" className="grid grid-cols-3 gap-1.5">
          {(
            [
              { id: 'expenses', label: 'Expenses', icon: Receipt, badge: expenses.length },
              {
                id: 'budgets',
                label: 'Budgets',
                icon: PiggyBank,
                badge: exceededActiveCount > 0 ? exceededActiveCount : budgets.length,
                alert: exceededActiveCount > 0,
              },
              { id: 'losses', label: 'Losses', icon: ShieldAlert, badge: losses.length },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = subTab === tab.id;
            const hasAlert = 'alert' in tab && tab.alert;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setSubTab(tab.id);
                  clearFeedback();
                }}
                className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-2xl border px-3 py-2 text-xs font-extrabold transition-colors sm:text-sm ${
                  active
                    ? 'border-emerald-300/50 bg-emerald-500/25 text-white shadow-xs'
                    : 'border-transparent bg-transparent text-slate-200/85 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{tab.label}</span>
                {hasAlert ? (
                  <span className="rounded-full bg-rose-500 px-1.5 py-0.5 text-[10px] font-extrabold text-white">
                    {tab.badge}!
                  </span>
                ) : (
                  <span className="rounded-full bg-white/10 px-1.5 py-0.5 text-[10px] font-bold text-slate-200">
                    {tab.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </Glass>

      {/* Instant High-Visibility Overspend Alert Banner */}
      {overspendAlert && (
        <div
          role="alert"
          aria-live="assertive"
          className={`flex flex-col gap-3 rounded-3xl border-2 p-4 shadow-lg ${
            overspendAlert.level === 'exceeded'
              ? 'border-rose-400 bg-rose-950/90 text-rose-50'
              : 'border-amber-300 bg-amber-950/90 text-amber-50'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              {overspendAlert.level === 'exceeded' ? (
                <AlertOctagon className="mt-0.5 h-6 w-6 shrink-0 text-rose-300" aria-hidden="true" />
              ) : (
                <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-amber-300" aria-hidden="true" />
              )}
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide uppercase ${
                      overspendAlert.level === 'exceeded'
                        ? 'bg-rose-500 text-white'
                        : 'bg-amber-400 text-slate-950'
                    }`}
                  >
                    {overspendAlert.level === 'exceeded'
                      ? 'Budget Exceeded'
                      : `Budget Warning (${overspendAlert.pct}%)`}
                  </span>
                  <h3 className="text-base font-extrabold text-white">
                    {overspendAlert.budgetName}
                  </h3>
                </div>
                <p className="mt-1 text-sm font-semibold">
                  Spent{' '}
                  <span className="font-extrabold">
                    {formatCurrencyAmount(overspendAlert.spent, currency)}
                  </span>{' '}
                  of{' '}
                  <span className="font-extrabold">
                    {formatCurrencyAmount(overspendAlert.limit, currency)}
                  </span>{' '}
                  ({overspendAlert.pct}% used · alert set at {overspendAlert.thresholdPct}%).
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setOverspendAlert(null)}
              aria-label="Dismiss budget alert"
              className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white transition-colors hover:bg-white/20"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {notifPermission === 'default' && (
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-white/15 pt-2.5">
              <span className="text-xs font-semibold text-white/85">
                Enable browser alerts to receive instant overspend notifications.
              </span>
              <button
                type="button"
                onClick={() => void handleRequestNotifications()}
                className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-white/30 bg-white/15 px-3 py-1.5 text-xs font-extrabold text-white transition-colors hover:bg-white/25"
              >
                <BellRing className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Enable Alerts</span>
              </button>
            </div>
          )}
        </div>
      )}

      {feedbackError && (
        <div
          role="alert"
          className="rounded-2xl border border-rose-400/60 bg-rose-950/80 px-4 py-3 text-sm font-semibold text-rose-100"
        >
          {feedbackError}
        </div>
      )}
      {feedbackSuccess && (
        <div
          role="status"
          className="flex items-center gap-2 rounded-2xl border border-emerald-300/50 bg-emerald-950/80 px-4 py-3 text-sm font-semibold text-emerald-100"
        >
          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
          <span>{feedbackSuccess}</span>
        </div>
      )}

      {/* ==================== EXPENSES SUB-TAB ==================== */}
      {subTab === 'expenses' && (
        <>
          <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Receipt className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
                <h2 className="text-base font-extrabold tracking-tight text-white">
                  Record Expense
                </h2>
              </div>
              <span className="text-xs font-bold text-emerald-200">
                Month: {formatCurrencyAmount(monthExpenseTotal, currency)}
              </span>
            </div>

            <form onSubmit={(e) => void handleRecordExpense(e)} className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="expense-title"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Expense Title
                  </label>
                  <input
                    id="expense-title"
                    type="text"
                    required
                    value={expenseTitle}
                    onChange={(e) => setExpenseTitle(e.target.value)}
                    placeholder="e.g., Dairy meal 70kg, Vet checkup"
                    className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="expense-amount"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Amount ({currency})
                  </label>
                  <input
                    id="expense-amount"
                    type="number"
                    min="0.01"
                    step="0.01"
                    required
                    value={expenseAmount}
                    onChange={(e) => setExpenseAmount(e.target.value)}
                    placeholder="0"
                    className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="expense-date"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Date
                  </label>
                  <input
                    id="expense-date"
                    type="date"
                    required
                    value={expenseDate}
                    onChange={(e) => setExpenseDate(e.target.value)}
                    className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="expense-activity"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Activity (Optional)
                  </label>
                  <select
                    id="expense-activity"
                    value={expenseActivityId}
                    onChange={(e) => setExpenseActivityId(e.target.value)}
                    className="min-h-10 w-full cursor-pointer rounded-xl border border-white/20 bg-slate-900/90 px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  >
                    <option value="">General / Whole Farm</option>
                    {groupedActivities.map((group) => (
                      <optgroup key={group.category.id} label={group.category.name}>
                        {group.items.map((activity) => (
                          <option key={activity.id} value={activity.id}>
                            {activity.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="expense-budget"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Budget Link
                  </label>
                  <select
                    id="expense-budget"
                    value={expenseBudgetChoice}
                    onChange={(e) => setExpenseBudgetChoice(e.target.value)}
                    className="min-h-10 w-full cursor-pointer rounded-xl border border-white/20 bg-slate-900/90 px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  >
                    <option value="auto">Auto-match active budget</option>
                    <option value="none">No budget (untracked)</option>
                    {budgets.map((budget) => (
                      <option key={budget.id} value={budget.id}>
                        {budget.name} ({budget.start_date} → {budget.end_date})
                      </option>
                    ))}
                  </select>
                  {expenseBudgetChoice === 'auto' && (
                    <p className="mt-1.5 text-xs font-semibold text-slate-200/80">
                      {autoMatchedBudget && autoMatchedStatus ? (
                        <>
                          Matches{' '}
                          <span className="font-extrabold text-emerald-200">
                            {autoMatchedBudget.name}
                          </span>{' '}
                          ({autoMatchedStatus.pct}% used)
                        </>
                      ) : (
                        'No active budget matches this date & activity yet.'
                      )}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="expense-notes"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Notes (Optional)
                  </label>
                  <input
                    id="expense-notes"
                    type="text"
                    value={expenseNotes}
                    onChange={(e) => setExpenseNotes(e.target.value)}
                    placeholder="Supplier, receipt ref, remarks…"
                    className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingExpense}
                className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-300/50 bg-emerald-500/30 px-4 py-2 text-sm font-extrabold text-white transition-colors hover:bg-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{savingExpense ? 'Saving…' : 'Record Expense'}</span>
              </button>
            </form>
          </Glass>

          {/* Expense Ledger */}
          <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold tracking-tight text-white">
                  Expense Ledger
                </h2>
                <p className="text-xs font-semibold text-slate-300/80">
                  {sortedExpenses.length} {sortedExpenses.length === 1 ? 'entry' : 'entries'}
                </p>
              </div>
              <select
                aria-label="Filter expenses by category"
                value={expenseCategoryFilter}
                onChange={(e) => setExpenseCategoryFilter(e.target.value)}
                className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-slate-900/90 px-3 py-1.5 text-xs font-bold text-white focus:border-emerald-300/70 focus:outline-none"
              >
                <option value="">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            {sortedExpenses.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/25 bg-white/[0.06] p-6 text-center text-sm font-semibold text-slate-200">
                No expenses recorded yet. Log your first farm cost above.
              </div>
            ) : (
              <ul className="space-y-2.5">
                {sortedExpenses.map((expense) => {
                  const activity = expense.activity_id
                    ? activityById.get(expense.activity_id)
                    : null;
                  const category = activity ? categoryById.get(activity.category_id) : null;
                  const linkedBudget = expense.budget_id
                    ? budgetById.get(expense.budget_id)
                    : null;
                  const isConfirming = confirmDeleteExpenseId === expense.id;

                  return (
                    <li
                      key={expense.id}
                      className="rounded-2xl border border-white/15 bg-white/[0.08] p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-extrabold text-white">
                            {expense.title}
                          </p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-300/85">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="h-3.5 w-3.5 text-emerald-300/80" aria-hidden="true" />
                              {expense.expense_date}
                            </span>
                            {activity && (
                              <span className="rounded-lg border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[11px] font-bold text-slate-100">
                                {category ? `${category.name} · ` : ''}
                                {activity.name}
                              </span>
                            )}
                            {linkedBudget && (
                              <span className="rounded-lg border border-emerald-300/35 bg-emerald-500/15 px-2 py-0.5 text-[11px] font-bold text-emerald-200">
                                Budget: {linkedBudget.name}
                              </span>
                            )}
                          </div>
                          {expense.notes && (
                            <p className="mt-1.5 text-xs text-slate-200/80">{expense.notes}</p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-sm font-extrabold text-rose-200">
                            {formatCurrencyAmount(expense.amount, currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteExpenseId(isConfirming ? null : expense.id)
                            }
                            aria-label={`Delete expense ${expense.title}`}
                            className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-slate-300 transition-colors hover:border-rose-400/50 hover:bg-rose-500/20 hover:text-rose-100"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {isConfirming && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-rose-400/50 bg-rose-950/70 px-3 py-2">
                          <span className="text-xs font-bold text-rose-100">
                            Remove this expense?
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteExpenseId(null)}
                              className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                clearFeedback();
                                void softDeleteExpense(expense.id)
                                  .then(() => {
                                    setConfirmDeleteExpenseId(null);
                                    setFeedbackSuccess('Expense removed.');
                                  })
                                  .catch((err) =>
                                    setFeedbackError(
                                      err instanceof Error
                                        ? err.message
                                        : 'Failed to remove expense.',
                                    ),
                                  );
                              }}
                              className="min-h-11 cursor-pointer rounded-xl border border-rose-300/60 bg-rose-500/80 px-3 py-1 text-xs font-extrabold text-white hover:bg-rose-500"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Glass>
        </>
      )}

      {/* ==================== BUDGETS SUB-TAB ==================== */}
      {subTab === 'budgets' && (
        <>
          <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <PiggyBank className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
              <h2 className="text-base font-extrabold tracking-tight text-white">Create Budget</h2>
            </div>

            <form onSubmit={(e) => void handleCreateBudget(e)} className="space-y-2.5">
              <div>
                <label
                  htmlFor="budget-name"
                  className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                >
                  Budget Name
                </label>
                <input
                  id="budget-name"
                  type="text"
                  required
                  value={budgetName}
                  onChange={(e) => setBudgetName(e.target.value)}
                  placeholder="e.g., Monthly Dairy Feed, Planting Season Inputs"
                  className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                />
              </div>

              <div>
                <p className="mb-1.5 text-xs font-bold tracking-wide text-slate-200/85 uppercase">
                  Period Type
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {PERIOD_TYPES.map((period) => (
                    <button
                      key={period.value}
                      type="button"
                      onClick={() => handlePeriodPreset(period.value)}
                      className={`min-h-11 cursor-pointer rounded-xl border px-3 py-2 text-xs font-extrabold transition-colors ${
                        budgetPeriodType === period.value
                          ? 'border-emerald-300/55 bg-emerald-500/25 text-white'
                          : 'border-white/15 bg-white/[0.06] text-slate-200/85 hover:bg-white/[0.12]'
                      }`}
                    >
                      {period.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-bold tracking-wide text-slate-200/85 uppercase">
                  Budget Scope
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'category', label: 'Category' },
                      { id: 'activity', label: 'Activity' },
                      { id: 'farm', label: 'Whole Farm' },
                    ] as const
                  ).map((scope) => (
                    <button
                      key={scope.id}
                      type="button"
                      onClick={() => setBudgetScopeMode(scope.id)}
                      className={`min-h-11 cursor-pointer rounded-xl border px-3 py-2 text-xs font-extrabold transition-colors ${
                        budgetScopeMode === scope.id
                          ? 'border-emerald-300/55 bg-emerald-500/25 text-white'
                          : 'border-white/15 bg-white/[0.06] text-slate-200/85 hover:bg-white/[0.12]'
                      }`}
                    >
                      {scope.label}
                    </button>
                  ))}
                </div>
              </div>

              {budgetScopeMode === 'category' && (
                <div>
                  <label
                    htmlFor="budget-category"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Select Category
                  </label>
                  <select
                    id="budget-category"
                    required
                    value={budgetCategoryId}
                    onChange={(e) => setBudgetCategoryId(e.target.value)}
                    className="min-h-10 w-full cursor-pointer rounded-xl border border-white/20 bg-slate-900/90 px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  >
                    <option value="">Choose category…</option>
                    {categories.map((cat) => (
                      <option key={cat.id} value={cat.id}>
                        {cat.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {budgetScopeMode === 'activity' && (
                <div>
                  <label
                    htmlFor="budget-activity"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Select Activity
                  </label>
                  <select
                    id="budget-activity"
                    required
                    value={budgetActivityId}
                    onChange={(e) => setBudgetActivityId(e.target.value)}
                    className="min-h-10 w-full cursor-pointer rounded-xl border border-white/20 bg-slate-900/90 px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  >
                    <option value="">Choose activity…</option>
                    {groupedActivities.map((group) => (
                      <optgroup key={group.category.id} label={group.category.name}>
                        {group.items.map((activity) => (
                          <option key={activity.id} value={activity.id}>
                            {activity.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>
              )}

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="budget-start"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Start Date
                  </label>
                  <input
                    id="budget-start"
                    type="date"
                    required
                    value={budgetStartDate}
                    onChange={(e) => setBudgetStartDate(e.target.value)}
                    className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="budget-end"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    End Date
                  </label>
                  <input
                    id="budget-end"
                    type="date"
                    required
                    value={budgetEndDate}
                    onChange={(e) => setBudgetEndDate(e.target.value)}
                    className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="budget-limit"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Limit Amount ({currency})
                  </label>
                  <input
                    id="budget-limit"
                    type="number"
                    min="1"
                    step="0.01"
                    required
                    value={budgetLimit}
                    onChange={(e) => setBudgetLimit(e.target.value)}
                    placeholder="e.g., 500000"
                    className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="budget-threshold"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Warning Threshold (%)
                  </label>
                  <input
                    id="budget-threshold"
                    type="number"
                    min="1"
                    max="100"
                    step="1"
                    required
                    value={budgetThreshold}
                    onChange={(e) => setBudgetThreshold(e.target.value)}
                    className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={savingBudget}
                className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-300/50 bg-emerald-500/30 px-4 py-2 text-sm font-extrabold text-white transition-colors hover:bg-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{savingBudget ? 'Creating…' : 'Create Budget'}</span>
              </button>
            </form>
          </Glass>

          {/* Budgets Progress List */}
          <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <h2 className="text-base font-extrabold tracking-tight text-white">
                Budget Tracking
              </h2>
              <span className="text-xs font-bold text-slate-300/80">
                {budgetEvaluations.length}{' '}
                {budgetEvaluations.length === 1 ? 'budget' : 'budgets'}
              </span>
            </div>

            {budgetEvaluations.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/25 bg-white/[0.06] p-6 text-center text-sm font-semibold text-slate-200">
                No budgets configured yet. Create a monthly or seasonal budget to enable overspend
                alerts.
              </div>
            ) : (
              <ul className="space-y-3">
                {budgetEvaluations.map(({ budget, status, isActive }) => {
                  const isExceeded = status.level === 'exceeded';
                  const isWarning = status.level === 'warning';
                  const barWidth = Math.min(100, Math.max(0, status.pct));
                  const barColor = isExceeded
                    ? '[&::-webkit-progress-value]:bg-rose-500 [&::-moz-progress-bar]:bg-rose-500'
                    : isWarning
                      ? '[&::-webkit-progress-value]:bg-amber-400 [&::-moz-progress-bar]:bg-amber-400'
                      : '[&::-webkit-progress-value]:bg-emerald-400 [&::-moz-progress-bar]:bg-emerald-400';
                  const cardBorder = isExceeded
                    ? 'border-rose-400/60 bg-rose-950/35'
                    : isWarning
                      ? 'border-amber-300/50 bg-amber-950/25'
                      : 'border-white/15 bg-white/[0.06]';
                  const isConfirming = confirmDeleteBudgetId === budget.id;
                  const diff = budget.limit_amount - status.spent;

                  return (
                    <li key={budget.id} className={`rounded-2xl border p-3 ${cardBorder}`}>
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="text-sm font-extrabold text-white">{budget.name}</h3>
                            {isExceeded ? (
                              <span className="rounded-full bg-rose-500 px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                                Budget Exceeded
                              </span>
                            ) : isWarning ? (
                              <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-[11px] font-extrabold text-slate-950">
                                Warning · {status.pct}%
                              </span>
                            ) : (
                              <span className="rounded-full border border-emerald-300/40 bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-200">
                                On Track · {status.pct}%
                              </span>
                            )}
                            {!isActive && (
                              <span className="rounded-full border border-white/20 bg-white/10 px-2 py-0.5 text-[10px] font-bold text-slate-300 uppercase">
                                Inactive Window
                              </span>
                            )}
                          </div>
                          <p className="mt-1 text-xs font-semibold text-slate-200/80">
                            {describeBudgetScope(budget)} ·{' '}
                            <span className="capitalize">{budget.period_type}</span> ·{' '}
                            {budget.start_date} to {budget.end_date}
                          </p>
                        </div>

                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteBudgetId(isConfirming ? null : budget.id)
                          }
                          aria-label={`Delete budget ${budget.name}`}
                          className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-slate-300 transition-colors hover:border-rose-400/50 hover:bg-rose-500/20 hover:text-rose-100"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>

                      {/* Live Progress Bar */}
                      <div className="mt-2.5">
                        <progress
                          aria-label={`${budget.name} spend progress`}
                          value={barWidth}
                          max={100}
                          className={`block h-3 w-full appearance-none rounded-full bg-slate-950/70 [&::-moz-progress-bar]:rounded-full [&::-webkit-progress-bar]:rounded-full [&::-webkit-progress-bar]:bg-slate-950/70 [&::-webkit-progress-value]:rounded-full [&::-webkit-progress-value]:transition-all [&::-webkit-progress-value]:duration-300 ${barColor}`}
                        />
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs font-bold">
                          <span className="text-white">
                            {formatCurrencyAmount(status.spent, currency)}{' '}
                            <span className="text-slate-300/80">
                              / {formatCurrencyAmount(budget.limit_amount, currency)}
                            </span>
                          </span>
                          <span
                            className={
                              isExceeded
                                ? 'text-rose-200'
                                : isWarning
                                  ? 'text-amber-200'
                                  : 'text-emerald-200'
                            }
                          >
                            {diff < 0
                              ? `Over by ${formatCurrencyAmount(Math.abs(diff), currency)}`
                              : `${formatCurrencyAmount(diff, currency)} remaining`}
                          </span>
                        </div>
                        <p className="mt-0.5 text-[11px] font-semibold text-slate-300/75">
                          Alert threshold: {budget.alert_threshold_pct}%
                        </p>
                      </div>

                      {isConfirming && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-rose-400/50 bg-rose-950/70 px-3 py-2">
                          <span className="text-xs font-bold text-rose-100">
                            Delete this budget? Logged expenses remain intact.
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteBudgetId(null)}
                              className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                clearFeedback();
                                void softDeleteBudget(budget.id)
                                  .then(() => {
                                    setConfirmDeleteBudgetId(null);
                                    setFeedbackSuccess('Budget deleted.');
                                  })
                                  .catch((err) =>
                                    setFeedbackError(
                                      err instanceof Error
                                        ? err.message
                                        : 'Failed to delete budget.',
                                    ),
                                  );
                              }}
                              className="min-h-11 cursor-pointer rounded-xl border border-rose-300/60 bg-rose-500/80 px-3 py-1 text-xs font-extrabold text-white hover:bg-rose-500"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Glass>
        </>
      )}

      {/* ==================== LOSSES SUB-TAB ==================== */}
      {subTab === 'losses' && (
        <>
          <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-5 w-5 shrink-0 text-amber-300" aria-hidden="true" />
                <h2 className="text-base font-extrabold tracking-tight text-white">
                  Log Non-Cash Loss
                </h2>
              </div>
              <span className="text-xs font-bold text-amber-200">
                Month: {formatCurrencyAmount(monthLossValue, currency)}
              </span>
            </div>

            <div className="mb-3 flex flex-wrap gap-1.5">
              {LOSS_REASON_PRESETS.map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setLossReason(preset)}
                  className={`min-h-11 cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                    lossReason === preset
                      ? 'border-amber-300/60 bg-amber-500/25 text-amber-100'
                      : 'border-white/15 bg-white/[0.06] text-slate-200/85 hover:bg-white/[0.12]'
                  }`}
                >
                  {preset}
                </button>
              ))}
            </div>

            <form onSubmit={(e) => void handleRecordLoss(e)} className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="loss-reason"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Reason / Incident
                  </label>
                  <input
                    id="loss-reason"
                    type="text"
                    required
                    value={lossReason}
                    onChange={(e) => setLossReason(e.target.value)}
                    placeholder="e.g., Spoiled milk, 2 chicks lost"
                    className="min-h-11 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="loss-date"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Date
                  </label>
                  <input
                    id="loss-date"
                    type="date"
                    required
                    value={lossDate}
                    onChange={(e) => setLossDate(e.target.value)}
                    className="min-h-11 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  />
                </div>

                <div>
                  <label
                    htmlFor="loss-activity"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Activity (Optional)
                  </label>
                  <select
                    id="loss-activity"
                    value={lossActivityId}
                    onChange={(e) => handleLossActivityChange(e.target.value)}
                    className="min-h-11 w-full cursor-pointer rounded-xl border border-white/20 bg-slate-900/90 px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  >
                    <option value="">General / Whole Farm</option>
                    {groupedActivities.map((group) => (
                      <optgroup key={group.category.id} label={group.category.name}>
                        {group.items.map((activity) => (
                          <option key={activity.id} value={activity.id}>
                            {activity.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="loss-product"
                    className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                  >
                    Product (Optional)
                  </label>
                  <select
                    id="loss-product"
                    value={selectedLossProduct?.id ?? ''}
                    onChange={(e) => handleLossProductChange(e.target.value)}
                    className="min-h-11 w-full cursor-pointer rounded-xl border border-white/20 bg-slate-900/90 px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
                  >
                    <option value="">None (enter value manually)</option>
                    {lossProducts.map((product) => (
                      <option key={product.id} value={product.id}>
                        {product.name} ({product.unit}) — {formatCurrencyAmount(product.default_unit_price, currency)}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label
                      htmlFor="loss-qty"
                      className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                    >
                      Quantity
                    </label>
                    <input
                      id="loss-qty"
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={lossQuantity}
                      onChange={(e) => handleLossQuantityChange(e.target.value)}
                      placeholder="Optional"
                      className="min-h-11 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="loss-value"
                      className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                    >
                      Est. Value ({currency})
                    </label>
                    <input
                      id="loss-value"
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={lossEstimatedValue}
                      onChange={(e) => setLossEstimatedValue(e.target.value)}
                      placeholder="0"
                      className="min-h-11 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                    />
                  </div>
                </div>
                {selectedLossProduct && (
                  <p className="text-xs font-semibold text-emerald-200/90">
                    {calculateLossEstimatedValue(lossQuantity, selectedLossProduct) !== null
                      ? `Auto: ${lossQuantity} ${selectedLossProduct.unit} × ${formatCurrencyAmount(selectedLossProduct.default_unit_price, currency)}`
                      : `Enter quantity (${selectedLossProduct.unit}) to auto-calculate value`}
                  </p>
                )}
              </div>

              <div>
                <label
                  htmlFor="loss-notes"
                  className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
                >
                  Notes (Optional)
                </label>
                <input
                  id="loss-notes"
                  type="text"
                  value={lossNotes}
                  onChange={(e) => setLossNotes(e.target.value)}
                  placeholder="Cause, corrective action taken…"
                  className="min-h-11 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                />
              </div>

              <button
                type="submit"
                disabled={savingLoss}
                className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-amber-300/50 bg-amber-500/25 px-4 py-2 text-sm font-extrabold text-amber-50 transition-colors hover:bg-amber-500/35 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{savingLoss ? 'Recording…' : 'Log Loss'}</span>
              </button>
            </form>
          </Glass>

          <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
            <div className="mb-3 flex items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-extrabold tracking-tight text-white">Loss History</h2>
                <p className="text-xs font-semibold text-slate-300/80">
                  Total estimated: {formatCurrencyAmount(totalLossValue, currency)}
                </p>
              </div>
              <span className="text-xs font-bold text-slate-300/80">
                {sortedLosses.length} {sortedLosses.length === 1 ? 'record' : 'records'}
              </span>
            </div>

            {sortedLosses.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/25 bg-white/[0.06] p-6 text-center text-sm font-semibold text-slate-200">
                No losses logged yet.
              </div>
            ) : (
              <ul className="space-y-2.5">
                {sortedLosses.map((loss) => {
                  const activity = loss.activity_id ? activityById.get(loss.activity_id) : null;
                  const category = activity ? categoryById.get(activity.category_id) : null;
                  const isConfirming = confirmDeleteLossId === loss.id;

                  return (
                    <li
                      key={loss.id}
                      className="rounded-2xl border border-white/15 bg-white/[0.08] p-3"
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-extrabold text-white">{loss.reason}</p>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs font-semibold text-slate-300/85">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="h-3.5 w-3.5 text-amber-300/80" aria-hidden="true" />
                              {loss.loss_date}
                            </span>
                            {loss.quantity !== null && (
                              <span className="rounded-lg border border-amber-300/35 bg-amber-500/15 px-2 py-0.5 text-[11px] font-bold text-amber-100">
                                Qty: {loss.quantity}
                              </span>
                            )}
                            {activity && (
                              <span className="rounded-lg border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[11px] font-bold text-slate-100">
                                {category ? `${category.name} · ` : ''}
                                {activity.name}
                              </span>
                            )}
                          </div>
                          {loss.notes && (
                            <p className="mt-1.5 text-xs text-slate-200/80">{loss.notes}</p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <span className="text-sm font-extrabold text-amber-200">
                            {formatCurrencyAmount(loss.estimated_value, currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setConfirmDeleteLossId(isConfirming ? null : loss.id)
                            }
                            aria-label={`Delete loss ${loss.reason}`}
                            className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-slate-300 transition-colors hover:border-rose-400/50 hover:bg-rose-500/20 hover:text-rose-100"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>

                      {isConfirming && (
                        <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-rose-400/50 bg-rose-950/70 px-3 py-2">
                          <span className="text-xs font-bold text-rose-100">
                            Remove this loss record?
                          </span>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteLossId(null)}
                              className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white"
                            >
                              Cancel
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                clearFeedback();
                                void softDeleteLoss(loss.id)
                                  .then(() => {
                                    setConfirmDeleteLossId(null);
                                    setFeedbackSuccess('Loss record removed.');
                                  })
                                  .catch((err) =>
                                    setFeedbackError(
                                      err instanceof Error
                                        ? err.message
                                        : 'Failed to remove loss record.',
                                    ),
                                  );
                              }}
                              className="min-h-11 cursor-pointer rounded-xl border border-rose-300/60 bg-rose-500/80 px-3 py-1 text-xs font-extrabold text-white hover:bg-rose-500"
                            >
                              Delete
                            </button>
                          </div>
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </Glass>
        </>
      )}
    </div>
  );
}

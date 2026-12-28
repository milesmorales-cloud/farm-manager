import { useLiveQuery } from 'dexie-react-hooks';
import { Glass } from 'glisse';
import { ChevronRight, FileDown, Plus } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type TouchEvent } from 'react';
import {
  computeDragOffset,
  computeDragOpacity,
  getTabDirection,
  isHorizontalDragIntent,
  isInEdgeZone,
  isSwipeBlockedTarget,
  resolveTabSwipe,
  type TabDirection,
} from './lib/tabSwipe';
import { AppShell, type AppTab } from './components/AppShell';
import { CategoryManager } from './components/CategoryManager';
import DebtorsView from './components/DebtorsView';
import ExpensesView from './components/ExpensesView';
import { ExportModal } from './components/ExportModal';
import { LoginScreen } from './components/LoginScreen';
import { ProfitBreakdownCard } from './components/ProfitBreakdownCard';
import { ProfileModal } from './components/ProfileModal';
import RemindersView from './components/RemindersView';
import SalesView from './components/SalesView';
import { WeatherStrip } from './components/WeatherStrip';
import { AuthProvider, useAuth, type AuthUser } from './context/AuthContext';
import { useBackstack } from './hooks/useBackstack';
import { db } from './lib/db';
import { APP_BACKGROUND_IMAGE, DEFAULT_CURRENCY, formatCurrencyAmount } from './lib/farmActions';
import { FarmIcon } from './lib/icons';
import { evaluateBudgetStatus } from './lib/opsActions';
import { calculateProfitSummary } from './lib/profitMetrics';
import { useSync } from './lib/sync';
import { applyOtaUpdate, useOtaState } from './lib/otaUpdater';
import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';

function formatSyncTimestamp(iso: string | null): string {
  if (!iso) {
    return 'Not synced yet';
  }
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) {
    return 'Not synced yet';
  }
  return parsed.toLocaleString([], {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function getLocalTodayIso(): string {
  const now = new Date();
  const year = now.getFullYear();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function AuthenticatedApp({ user }: { user: AuthUser }) {
  const { isOfflineSession, signOut } = useAuth();
  const [activeTab, setActiveTab] = useState<AppTab>(() => {
    try {
      const raw = localStorage.getItem('farm_manager_camera_return');
      localStorage.removeItem('farm_manager_camera_return');
      const ts = raw ? Number(raw) : NaN;
      return Number.isFinite(ts) && Date.now() - ts < 2 * 60 * 1000 ? 'reminders' : 'dashboard';
    } catch {
      return 'dashboard';
    }
  });
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(null);
  const [profileModalOpen, setProfileModalOpen] = useState(false);
  const [profileModalSection, setProfileModalSection] = useState<'profile' | 'categories'>(
    'profile',
  );
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const { status, pendingCount, lastSyncedAt, triggerSync, error } = useSync(user.id, user);
  const { status: otaStatus, version } = useOtaState();

  const profile = useLiveQuery(() => db.profiles.get(user.id), [user.id]);

  const categories = useLiveQuery(
    () =>
      db.categories
        .where('user_id')
        .equals(user.id)
        .filter((category) => category.deleted_at === null)
        .sortBy('name'),
    [user.id],
    [],
  );

  const activities = useLiveQuery(
    () =>
      db.activities
        .where('user_id')
        .equals(user.id)
        .filter((activity) => activity.deleted_at === null)
        .toArray(),
    [user.id],
    [],
  );

  const products = useLiveQuery(
    () =>
      db.products
        .where('user_id')
        .equals(user.id)
        .filter((product) => product.deleted_at === null)
        .toArray(),
    [user.id],
    [],
  );

  const dashboardSales = useLiveQuery(
    () =>
      db.sales
        .where('user_id')
        .equals(user.id)
        .filter((sale) => sale.deleted_at === null)
        .toArray(),
    [user.id],
    [],
  );

  const dashboardPayments = useLiveQuery(
    () =>
      db.debt_payments
        .where('user_id')
        .equals(user.id)
        .filter((payment) => payment.deleted_at === null)
        .toArray(),
    [user.id],
    [],
  );

  const dashboardBudgets = useLiveQuery(
    () =>
      db.budgets
        .where('user_id')
        .equals(user.id)
        .filter((budget) => budget.deleted_at === null)
        .toArray(),
    [user.id],
    [],
  );

  const dashboardExpenses = useLiveQuery(
    () =>
      db.expenses
        .where('user_id')
        .equals(user.id)
        .filter((expense) => expense.deleted_at === null)
        .toArray(),
    [user.id],
    [],
  );

  const dashboardReminders = useLiveQuery(
    () =>
      db.reminders
        .where('user_id')
        .equals(user.id)
        .filter((reminder) => reminder.deleted_at === null)
        .toArray(),
    [user.id],
    [],
  );

  const countsByCategory = useMemo(() => {
    const map = new Map<string, { activeActivities: number; products: number }>();
    for (const activity of activities) {
      const current = map.get(activity.category_id) ?? { activeActivities: 0, products: 0 };
      if (activity.status === 'active') {
        current.activeActivities += 1;
      }
      map.set(activity.category_id, current);
    }
    for (const product of products) {
      const current = map.get(product.category_id) ?? { activeActivities: 0, products: 0 };
      current.products += 1;
      map.set(product.category_id, current);
    }
    return map;
  }, [activities, products]);

  const selectedCategory = useMemo(
    () => categories.find((category) => category.id === selectedCategoryId) ?? null,
    [categories, selectedCategoryId],
  );

  const fallbackFarmName = user.full_name?.trim()
    ? `${user.full_name.trim().split(/\s+/)[0]}'s Farm`
    : 'My Farm';
  const farmName = profile?.farm_name || fallbackFarmName;
  const currency = profile?.currency || DEFAULT_CURRENCY;

  const dashboardPaymentsBySale = useMemo(() => {
    const map = new Map<string, number>();
    for (const payment of dashboardPayments ?? []) {
      map.set(payment.sale_id, (map.get(payment.sale_id) ?? 0) + payment.amount);
    }
    return map;
  }, [dashboardPayments]);

  const todayIso = useMemo(() => getLocalTodayIso(), []);

  const thisMonthStart = useMemo(() => `${todayIso.slice(0, 7)}-01`, [todayIso]);

  const cashCollectedThisMonth = useMemo(() => {
    return (dashboardSales ?? []).reduce((sum, sale) => {
      if (sale.sale_date < thisMonthStart) {
        return sum;
      }
      return sum + sale.amount_paid + (dashboardPaymentsBySale.get(sale.id) ?? 0);
    }, 0);
  }, [dashboardSales, dashboardPaymentsBySale, thisMonthStart]);

  const netCashThisMonth = useMemo(
    () =>
      calculateProfitSummary({
        sales: dashboardSales ?? [],
        debtPayments: dashboardPayments ?? [],
        expenses: dashboardExpenses ?? [],
        losses: [],
        activities: [],
        categories: [],
        period: 'month',
        now: new Date(),
      }).netCash,
    [dashboardSales, dashboardPayments, dashboardExpenses],
  );

  const totalOwedByDebtors = useMemo(() => {
    return (dashboardSales ?? []).reduce((sum, sale) => {
      const balance =
        sale.total_amount - sale.amount_paid - (dashboardPaymentsBySale.get(sale.id) ?? 0);
      return sum + (balance > 0 ? balance : 0);
    }, 0);
  }, [dashboardSales, dashboardPaymentsBySale]);

  const activityCategoryMap = useMemo(
    () => new Map(activities.map((activity) => [activity.id, activity.category_id])),
    [activities],
  );

  const budgetKpi = useMemo(() => {
    const activeBudgets = (dashboardBudgets ?? []).filter(
      (budget) => budget.start_date <= todayIso && todayIso <= budget.end_date,
    );
    const monthExpenses = (dashboardExpenses ?? []).reduce(
      (sum, expense) => (expense.expense_date >= thisMonthStart ? sum + expense.amount : sum),
      0,
    );

    if (activeBudgets.length === 0) {
      return {
        hasActiveBudgets: false,
        spent: monthExpenses,
        limit: 0,
        anyExceeded: false,
        anyWarning: false,
        exceededCount: 0,
        activeCount: 0,
      };
    }

    let totalSpent = 0;
    let totalLimit = 0;
    let exceededCount = 0;
    let warningCount = 0;

    for (const budget of activeBudgets) {
      const status = evaluateBudgetStatus(budget, dashboardExpenses ?? [], activityCategoryMap);
      totalSpent += status.spent;
      totalLimit += status.limit;
      if (status.level === 'exceeded') {
        exceededCount += 1;
      } else if (status.level === 'warning') {
        warningCount += 1;
      }
    }

    return {
      hasActiveBudgets: true,
      spent: Math.round(totalSpent * 100) / 100,
      limit: Math.round(totalLimit * 100) / 100,
      anyExceeded: exceededCount > 0,
      anyWarning: warningCount > 0,
      exceededCount,
      activeCount: activeBudgets.length,
    };
  }, [dashboardBudgets, dashboardExpenses, activityCategoryMap, todayIso, thisMonthStart]);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return undefined;
    let cancelled = false;
    let handle: { remove: () => Promise<void> } | null = null;
    void LocalNotifications.addListener('localNotificationActionPerformed', () => {
      setActiveTab('reminders');
    }).then((h) => {
      if (cancelled) void h.remove();
      else handle = h;
    });
    return () => {
      cancelled = true;
      if (handle) void handle.remove();
    };
  }, []);

  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const intervalId = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  const reminderKpi = useMemo(() => {
    const sevenDaysMs = nowMs + 7 * 24 * 60 * 60 * 1000;
    let upcoming7d = 0;
    let overdue = 0;

    for (const reminder of dashboardReminders ?? []) {
      if (reminder.is_completed) continue;
      const dueMs = new Date(reminder.due_at).getTime();
      if (Number.isNaN(dueMs)) continue;
      if (dueMs < nowMs) {
        overdue += 1;
      } else if (dueMs <= sevenDaysMs) {
        upcoming7d += 1;
      }
    }

    return { upcoming7d, overdue };
  }, [dashboardReminders, nowMs]);
  const ownerDisplay =
    profile?.full_name?.trim() || user.full_name?.trim() || user.email || 'Farm Owner';
  const ownerSubtitle = `${ownerDisplay} · ${currency}`;
  const syncNote = `Sync: ${
    status === 'offline'
      ? 'Offline'
      : status === 'syncing'
        ? 'Syncing…'
        : status === 'error'
          ? 'Sync Error'
          : 'Online'
  } · ${pendingCount > 0 ? `${pendingCount} pending` : 'Up to date'} · Last synced ${formatSyncTimestamp(
    lastSyncedAt,
  )}`;

  const { navigateTab, showExitToast } = useBackstack({
    activeTab,
    setActiveTab,
    categoryOpen: Boolean(selectedCategory) && activeTab === 'dashboard',
    closeCategory: () => setSelectedCategoryId(null),
  });

  const handleTabChange = (tab: AppTab) => {
    navigateTab(tab);
    if (tab === 'dashboard') {
      setSelectedCategoryId(null);
    }
  };

  const swipeStart = useRef<{ x: number; y: number; t: number } | null>(null);
  const dragging = useRef(false);
  const contentRef = useRef<HTMLDivElement>(null);
  const swipeDisabled = profileModalOpen || exportModalOpen || Boolean(selectedCategory);

  const [tabTransition, setTabTransition] = useState<{ tab: AppTab; direction: TabDirection | null }>({
    tab: activeTab,
    direction: null,
  });
  if (tabTransition.tab !== activeTab) {
    setTabTransition({ tab: activeTab, direction: getTabDirection(tabTransition.tab, activeTab) });
  }
  const enterClass =
    tabTransition.direction === 'right'
      ? 'tab-enter-from-right'
      : tabTransition.direction === 'left'
        ? 'tab-enter-from-left'
        : '';

  const applyDrag = (offsetPx: number) => {
    const el = contentRef.current;
    if (!el) return;
    el.style.transition = 'none';
    el.style.transform = `translate3d(${offsetPx}px, 0, 0)`;
    el.style.opacity = String(computeDragOpacity(offsetPx));
  };

  const resetDrag = (animated: boolean) => {
    dragging.current = false;
    const el = contentRef.current;
    if (!el) return;
    el.style.transition = animated
      ? 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease-out'
      : 'none';
    el.style.transform = 'translate3d(0px, 0, 0)';
    el.style.opacity = '1';
  };

  const handleSwipeStart = (e: TouchEvent<HTMLElement>) => {
    const touch = e.touches[0];
    dragging.current = false;
    if (swipeDisabled || e.touches.length > 1 || !touch || isSwipeBlockedTarget(e.target)) {
      swipeStart.current = null;
      return;
    }
    const el = contentRef.current;
    if (el) el.style.transition = 'none';
    swipeStart.current = { x: touch.clientX, y: touch.clientY, t: Date.now() };
  };

  const handleSwipeMove = (e: TouchEvent<HTMLElement>) => {
    const start = swipeStart.current;
    const touch = e.touches[0];
    if (!start || !touch || swipeDisabled) return;
    if (e.touches.length > 1) {
      swipeStart.current = null;
      if (dragging.current) resetDrag(true);
      return;
    }
    if (isInEdgeZone(start.x, window.innerWidth)) return;
    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;
    if (!dragging.current) {
      if (!isHorizontalDragIntent(dx, dy)) return;
      dragging.current = true;
    }
    applyDrag(computeDragOffset(dx, activeTab));
  };

  const handleSwipeCancel = () => {
    swipeStart.current = null;
    if (dragging.current) resetDrag(true);
  };

  const handleSwipeEnd = (e: TouchEvent<HTMLElement>) => {
    const start = swipeStart.current;
    swipeStart.current = null;
    const touch = e.changedTouches[0];
    if (!start || swipeDisabled || !touch) {
      if (dragging.current) resetDrag(true);
      return;
    }
    const next = resolveTabSwipe({
      startX: start.x,
      startY: start.y,
      endX: touch.clientX,
      endY: touch.clientY,
      durationMs: Date.now() - start.t,
      viewportWidth: window.innerWidth,
      currentTab: activeTab,
    });
    if (next) {
      resetDrag(false);
      handleTabChange(next);
      window.scrollTo({ top: 0, behavior: 'auto' });
    } else if (dragging.current) {
      resetDrag(true);
    }
  };

  const openProfileModal = (section: 'profile' | 'categories' = 'profile') => {
    setProfileModalSection(section);
    setProfileModalOpen(true);
  };

  return (
    <AppShell
      farmName={farmName}
      ownerSubtitle={ownerSubtitle}
      activeTab={activeTab}
      onTabChange={handleTabChange}
      syncStatus={status}
      pendingCount={pendingCount}
      lastSyncedAt={lastSyncedAt}
      syncError={error}
      onSync={() => void triggerSync()}
      onOpenProfile={() => openProfileModal('profile')}
      onSignOut={() => void signOut()}
      isOfflineSession={isOfflineSession}
      onTouchStart={handleSwipeStart}
      onTouchMove={handleSwipeMove}
      onTouchEnd={handleSwipeEnd}
      onTouchCancel={handleSwipeCancel}
    >
      {otaStatus === 'ready' && version && (
        <Glass
          variant="regular"
          className="rounded-md bg-emerald-600/90 px-4 py-2.5 text-sm font-medium text-emerald-100 shadow-sm"
        >
          <div className="flex items-center gap-3">
            <span className="font-medium">Update v{version} ready — Restart</span>
            <button
              onClick={() => applyOtaUpdate()}
              className="ml-2 hover:opacity-80 transition-opacity"
              aria-label="Apply update"
            >
              Restart
            </button>
          </div>
        </Glass>
      )}
      <div key={activeTab} ref={contentRef} className={`flex flex-col gap-3 will-change-transform ${enterClass}`}>
      {activeTab === 'dashboard' ? (
        selectedCategory ? (
          <CategoryManager
            userId={user.id}
            category={selectedCategory}
            currency={currency}
            onBack={() => setSelectedCategoryId(null)}
          />
        ) : (
          <>
            <WeatherStrip />
            <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
              <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2.5">
                <h2 className="text-lg font-extrabold tracking-tight text-white">
                  Farm Snapshot
                </h2>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setExportModalOpen(true)}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-2xl border border-white/25 bg-white/[0.12] px-3.5 py-2 text-xs font-extrabold text-white transition-colors hover:border-emerald-300/50 hover:bg-white/[0.2]"
                  >
                    <FileDown className="h-4 w-4 shrink-0 text-emerald-200" aria-hidden="true" />
                    <span>Export PDF</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveTab('sales')}
                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-2xl border border-emerald-300/45 bg-emerald-500/20 px-3.5 py-2 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
                  >
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Record Sale</span>
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                <button
                  type="button"
                  onClick={() => setActiveTab('sales')}
                  className="flex min-h-20 cursor-pointer flex-col justify-between rounded-2xl border border-white/15 bg-white/[0.08] p-3 text-left transition-colors hover:border-emerald-300/50 hover:bg-white/[0.12]"
                >
                  <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase">
                    Cash Collected (Month)
                  </p>
                  <p className="mt-1.5 text-xl font-extrabold text-emerald-200 sm:text-2xl">
                    {formatCurrencyAmount(cashCollectedThisMonth, currency)}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('expenses')}
                  className="flex min-h-20 cursor-pointer flex-col justify-between rounded-2xl border border-white/15 bg-white/[0.08] p-3 text-left transition-colors hover:border-emerald-300/50 hover:bg-white/[0.12]"
                >
                  <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase">
                    Net Cash Profit (Month)
                  </p>
                  <p
                    className={`mt-1.5 text-xl font-extrabold sm:text-2xl ${netCashThisMonth >= 0 ? 'text-emerald-200' : 'text-rose-200'}`}
                  >
                    {netCashThisMonth < 0 ? '-' : ''}
                    {formatCurrencyAmount(Math.abs(netCashThisMonth), currency)}
                  </p>
                  <p className="mt-0.5 text-[11px] text-slate-300/70">Cash collected minus expenses</p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('debtors')}
                  className="flex min-h-20 cursor-pointer flex-col justify-between rounded-2xl border border-white/15 bg-white/[0.08] p-3 text-left transition-colors hover:border-rose-300/50 hover:bg-white/[0.12]"
                >
                  <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase">
                    Total Owed by Debtors
                  </p>
                  <p className="mt-1.5 text-xl font-extrabold text-rose-200 sm:text-2xl">
                    {formatCurrencyAmount(totalOwedByDebtors, currency)}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('expenses')}
                  className={`flex min-h-20 cursor-pointer flex-col justify-between rounded-2xl border p-3 text-left transition-colors ${
                    budgetKpi.anyExceeded
                      ? 'border-rose-400/75 bg-rose-950/65 hover:bg-rose-950/80'
                      : budgetKpi.anyWarning
                        ? 'border-amber-300/60 bg-amber-950/45 hover:bg-amber-950/60'
                        : 'border-white/15 bg-white/[0.08] hover:border-emerald-300/50 hover:bg-white/[0.12]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p
                      className={`text-xs font-bold tracking-wide uppercase ${
                        budgetKpi.anyExceeded ? 'text-rose-100' : 'text-slate-200/80'
                      }`}
                    >
                      Spent vs. Budget
                    </p>
                    {budgetKpi.anyExceeded && (
                      <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-extrabold text-white">
                        Exceeded
                      </span>
                    )}
                  </div>
                  {budgetKpi.hasActiveBudgets ? (
                    <div className="mt-1.5">
                      <p
                        className={`text-lg font-extrabold sm:text-xl ${
                          budgetKpi.anyExceeded
                            ? 'text-rose-200'
                            : budgetKpi.anyWarning
                              ? 'text-amber-200'
                              : 'text-white'
                        }`}
                      >
                        {formatCurrencyAmount(budgetKpi.spent, currency)}
                      </p>
                      <p className="mt-0.5 text-xs font-semibold text-slate-200/85">
                        of {formatCurrencyAmount(budgetKpi.limit, currency)} ({budgetKpi.activeCount}{' '}
                        active)
                      </p>
                    </div>
                  ) : (
                    <div className="mt-1.5">
                      <p className="text-lg font-extrabold text-white sm:text-xl">
                        {formatCurrencyAmount(budgetKpi.spent, currency)}
                      </p>
                      <p className="mt-0.5 text-xs font-semibold text-slate-300/80">
                        No active budget set
                      </p>
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab('reminders')}
                  className={`flex min-h-20 cursor-pointer flex-col justify-between rounded-2xl border p-3 text-left transition-colors ${
                    reminderKpi.overdue > 0
                      ? 'border-amber-300/60 bg-amber-950/40 hover:bg-amber-950/55'
                      : 'border-white/15 bg-white/[0.08] hover:border-emerald-300/50 hover:bg-white/[0.12]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold tracking-wide text-slate-200/80 uppercase">
                      Reminders (Next 7d)
                    </p>
                    {reminderKpi.overdue > 0 && (
                      <span className="rounded-full bg-rose-500 px-2 py-0.5 text-[10px] font-extrabold text-white">
                        {reminderKpi.overdue} overdue
                      </span>
                    )}
                  </div>
                  <div className="mt-1.5">
                    <p className="text-xl font-extrabold text-white sm:text-2xl">
                      {reminderKpi.upcoming7d}
                    </p>
                    <p className="mt-0.5 text-xs font-semibold text-slate-200/85">
                      {reminderKpi.upcoming7d === 1 ? 'task due soon' : 'tasks due soon'}
                    </p>
                  </div>
                </button>
              </div>
            </Glass>

            <ProfitBreakdownCard
              userId={user.id}
              currency={currency}
              sales={dashboardSales ?? []}
              debtPayments={dashboardPayments ?? []}
              expenses={dashboardExpenses ?? []}
              activities={activities}
              categories={categories}
            />

            <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-2.5">
                  <h2 className="text-lg font-extrabold tracking-tight text-white">
                    Farm Categories
                  </h2>
                  <span className="rounded-full border border-emerald-300/40 bg-emerald-400/20 px-3 py-1 text-xs font-bold text-emerald-100">
                    {categories.length} active
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => openProfileModal('categories')}
                  className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-2xl border border-emerald-300/45 bg-emerald-500/20 px-3.5 py-2 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Add Category</span>
                </button>
              </div>

              {categories.length === 0 ? (
                <div className="mt-3 rounded-2xl border border-dashed border-white/25 bg-white/[0.06] p-4 text-center text-sm font-semibold text-slate-200">
                  Syncing local farm categories…
                </div>
              ) : (
                <ul className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {categories.map((category) => {
                    const stats = countsByCategory.get(category.id) ?? {
                      activeActivities: 0,
                      products: 0,
                    };

                    return (
                      <li key={category.id}>
                        <button
                          type="button"
                          onClick={() => setSelectedCategoryId(category.id)}
                          aria-label={`Manage ${category.name} activities and products`}
                          className="group flex min-h-28 w-full cursor-pointer flex-col justify-between rounded-2xl border border-white/15 bg-white/[0.08] p-3 text-left transition-colors hover:border-emerald-300/55 hover:bg-white/[0.14]"
                        >
                          <div>
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex min-w-0 items-center gap-2.5">
                                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-300/35 bg-emerald-500/25 text-emerald-200">
                                  <FarmIcon
                                    name={category.icon ?? category.slug ?? category.name}
                                    className="h-5 w-5"
                                  />
                                </span>
                                <h3 className="truncate text-lg font-extrabold text-white">
                                  {category.name}
                                </h3>
                              </div>
                              <span className="shrink-0 rounded-lg border border-white/15 bg-white/[0.08] px-2.5 py-0.5 text-xs font-bold tracking-wide text-slate-100 uppercase">
                                {category.type}
                              </span>
                            </div>

                            {category.description && (
                              <p className="mt-2 text-sm leading-relaxed text-slate-100/85">
                                {category.description}
                              </p>
                            )}
                          </div>

                          <div className="mt-3 flex items-center justify-between gap-2 border-t border-white/10 pt-2.5">
                            <span className="text-xs font-bold text-emerald-200">
                              {stats.activeActivities}{' '}
                              {stats.activeActivities === 1 ? 'activity' : 'activities'} ·{' '}
                              {stats.products} {stats.products === 1 ? 'product' : 'products'}
                            </span>
                            <span className="inline-flex items-center gap-1 text-xs font-extrabold text-white/90 group-hover:text-emerald-200">
                              <span>Manage</span>
                              <ChevronRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                            </span>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Glass>
          </>
        )
      ) : activeTab === 'sales' ? (
        <SalesView userId={user.id} currency={currency} />
      ) : activeTab === 'debtors' ? (
        <DebtorsView userId={user.id} currency={currency} />
      ) : activeTab === 'expenses' ? (
        <ExpensesView userId={user.id} currency={currency} />
      ) : (
        <RemindersView userId={user.id} />
      )}
      </div>

      <ProfileModal
        open={profileModalOpen}
        onClose={() => setProfileModalOpen(false)}
        userId={user.id}
        userEmail={user.email}
        fallbackFullName={user.full_name}
        fallbackFarmName={fallbackFarmName}
        profile={profile}
        initialSection={profileModalSection}
        syncNote={syncNote}
      />

      <ExportModal
        open={exportModalOpen}
        onClose={() => setExportModalOpen(false)}
        userId={user.id}
      />

      {showExitToast ? (
        <div className="pointer-events-none fixed inset-x-0 bottom-24 z-[60] flex justify-center px-4">
          <Glass
            variant="regular"
            role="status"
            aria-live="polite"
            className="rounded-full px-5 py-3 text-sm font-bold text-white"
          >
            Press back again to exit
          </Glass>
        </div>
      ) : null}
    </AppShell>
  );
}

function AppContent() {
  const { user, loading } = useAuth();
  const isNative = Capacitor.isNativePlatform();

  if (loading) {
    return (
      <main
        data-theme="dark"
        className="relative flex min-h-svh flex-col items-center justify-center px-4 text-slate-50"
        style={{ paddingTop: isNative ? 'max(env(safe-area-inset-top, 0px), 2.5rem)' : undefined }}
      >
        <img
          data-glisse-backdrop=""
          src={APP_BACKGROUND_IMAGE}
          alt=""
          aria-hidden="true"
          className="fixed inset-0 -z-20 h-full w-full object-cover object-center"
        />
        <div
          aria-hidden="true"
          className="fixed inset-0 -z-10 bg-gradient-to-b from-slate-950/65 via-emerald-950/55 to-slate-950/75"
        />
        <Glass variant="regular" className="rounded-3xl px-8 py-6">
          <div role="status" aria-live="polite" className="flex flex-col items-center gap-3">
            <span
              className="h-8 w-8 animate-spin rounded-full border-4 border-emerald-300 border-t-transparent"
              aria-hidden="true"
            />
            <p className="text-base font-bold text-white">Loading Farm Manager…</p>
          </div>
        </Glass>
      </main>
    );
  }

  if (!user) {
    return <LoginScreen />;
  }

  return <AuthenticatedApp user={user} />;
}

export default function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

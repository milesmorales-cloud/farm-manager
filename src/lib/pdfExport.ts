import { Capacitor } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { jsPDF } from 'jspdf';
import type { RowInput } from 'jspdf-autotable';
import {
  db,
  type Activity,
  type Budget,
  type Category,
  type Customer,
  type DebtPayment,
  type Expense,
  type Loss,
  type Product,
  type Profile,
  type Reminder,
  type Sale,
} from './db';
import { DEFAULT_CURRENCY } from './farmActions';
import { evaluateBudgetStatus, type BudgetAlertStatus } from './opsActions';

export interface FarmReportOptions {
  userId: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  categoryId?: string; // 'all' or specific category id
}

export interface DebtorLedgerRow {
  customerId: string | null;
  customerName: string;
  phone: string;
  unpaidSalesCount: number;
  remainingBalance: number;
}

export interface SaleBreakdownRow {
  sale: Sale;
  categoryActivityLabel: string;
  productLabel: string;
  quantityLabel: string;
  cashPaidTotal: number;
  statusLabel: 'Paid' | 'Partial' | 'Unpaid';
}

export interface BudgetProgressRow {
  budget: Budget;
  scopeLabel: string;
  status: BudgetAlertStatus;
}

export interface FarmReportSummary {
  totalSalesValue: number;
  upfrontSalesCash: number;
  debtRepaymentsInRange: number;
  cashCollected: number;
  totalOutstandingDebt: number;
  totalExpenses: number;
  estimatedLosses: number;
  netCashFlow: number;
  salesCount: number;
  expensesCount: number;
  activeDebtorsCount: number;
  lossesCount: number;
  budgetsCount: number;
  remindersCount: number;
}

export interface FarmReportData {
  farmName: string;
  ownerName: string;
  currency: string;
  startDate: string;
  endDate: string;
  categoryScopeLabel: string;
  generatedAt: Date;
  summary: FarmReportSummary;
  salesRows: SaleBreakdownRow[];
  debtorRows: DebtorLedgerRow[];
  expenses: Expense[];
  budgetRows: BudgetProgressRow[];
  losses: Loss[];
  reminders: Reminder[];
  activityById: Map<string, Activity>;
  categoryById: Map<string, Category>;
}

export interface BuiltFarmReportPdf {
  doc: jsPDF;
  filename: string;
  summary: FarmReportSummary;
}

type JsPdfWithAutoTable = jsPDF & {
  lastAutoTable?: {
    finalY?: number;
  };
};

const PAGE_MARGIN_X = 14;
const PAGE_MARGIN_TOP = 14;
const PAGE_MARGIN_BOTTOM = 18;

const COLOR_EMERALD_DARK: [number, number, number] = [6, 95, 70];
const COLOR_EMERALD_ACCENT: [number, number, number] = [16, 185, 129];
const COLOR_EMERALD_TINT: [number, number, number] = [236, 253, 245];
const COLOR_SLATE_DARK: [number, number, number] = [15, 23, 42];
const COLOR_SLATE_MUTED: [number, number, number] = [71, 85, 105];
const COLOR_BORDER: [number, number, number] = [203, 213, 225];
const COLOR_ROW_ALT: [number, number, number] = [248, 250, 252];
const COLOR_ROSE: [number, number, number] = [190, 18, 60];
const COLOR_AMBER: [number, number, number] = [180, 83, 9];

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export function getLocalDateIso(date: Date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function normalizeCurrencyCode(currency?: string | null): string {
  const cleaned = (currency ?? DEFAULT_CURRENCY)
    .trim()
    .toUpperCase()
    .replace(/[^A-Z]/g, '');
  return cleaned.slice(0, 6) || DEFAULT_CURRENCY;
}

/**
 * ASCII-safe currency formatting for jsPDF standard fonts (Helvetica/WinAnsi).
 */
export function formatPdfCurrency(amount: number, currency: string = DEFAULT_CURRENCY): string {
  const code = normalizeCurrencyCode(currency);
  const safe = Number.isFinite(amount) ? roundMoney(amount) : 0;
  const negative = safe < 0;
  const abs = Math.abs(safe);
  const hasFraction = Math.abs(abs % 1) > 0.0001;
  const formatted = new Intl.NumberFormat('en-US', {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(abs);
  return negative ? `-${code} ${formatted}` : `${code} ${formatted}`;
}

function formatPdfNumber(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const hasFraction = Math.abs(safe % 1) > 0.0001;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: hasFraction ? 1 : 0,
    maximumFractionDigits: 2,
  }).format(safe);
}

function formatIsoDateLabel(isoDate: string): string {
  const parts = isoDate.slice(0, 10).split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    return isoDate;
  }
  const [year, month, day] = parts;
  const date = new Date(year, month - 1, day);
  return date.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatReminderDueDate(isoDateTime: string): string {
  const parsed = new Date(isoDateTime);
  if (Number.isNaN(parsed.getTime())) {
    return isoDateTime;
  }
  return parsed.toLocaleDateString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
  });
}

function formatGeneratedTimestamp(date: Date): string {
  return date.toLocaleString('en-US', {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function capitalize(value: string): string {
  if (!value) return '';
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export interface ReportFilterInputs {
  profile: Profile | undefined;
  categories: ReadonlyArray<Category>;
  activities: ReadonlyArray<Activity>;
  products: ReadonlyArray<Product>;
  customers: ReadonlyArray<Customer>;
  sales: ReadonlyArray<Sale>;
  debtPayments: ReadonlyArray<DebtPayment>;
  expenses: ReadonlyArray<Expense>;
  budgets: ReadonlyArray<Budget>;
  losses: ReadonlyArray<Loss>;
  reminders: ReadonlyArray<Reminder>;
  startDate: string;
  endDate: string;
  categoryId?: string;
}

/**
 * Pure report data aggregator shared by ExportModal live preview and PDF generation
 * so displayed counts and exported PDF numbers always match 1:1.
 */
export function buildFarmReportData(inputs: ReportFilterInputs): FarmReportData {
  const startDate = inputs.startDate.trim();
  const endDate = inputs.endDate.trim();
  const scopedCategoryId =
    inputs.categoryId && inputs.categoryId !== 'all' ? inputs.categoryId : null;

  const categoryById = new Map(inputs.categories.map((c) => [c.id, c]));
  const activityById = new Map(inputs.activities.map((a) => [a.id, a]));
  const activityCategoryMap = new Map(inputs.activities.map((a) => [a.id, a.category_id]));
  const productById = new Map(inputs.products.map((p) => [p.id, p]));
  const customerById = new Map(inputs.customers.map((c) => [c.id, c]));
  const budgetById = new Map(inputs.budgets.map((b) => [b.id, b]));
  const saleById = new Map(inputs.sales.map((s) => [s.id, s]));

  const activeCategories = inputs.categories.filter((c) => c.deleted_at === null);
  const scopedCategory = scopedCategoryId
    ? activeCategories.find((c) => c.id === scopedCategoryId) ?? categoryById.get(scopedCategoryId)
    : null;

  const allActiveSales = inputs.sales.filter((s) => s.deleted_at === null);
  const allActivePayments = inputs.debtPayments.filter((p) => p.deleted_at === null);
  const allActiveExpenses = inputs.expenses.filter((e) => e.deleted_at === null);
  const allActiveBudgets = inputs.budgets.filter((b) => b.deleted_at === null);
  const allActiveLosses = inputs.losses.filter((l) => l.deleted_at === null);
  const allActiveReminders = inputs.reminders.filter((r) => r.deleted_at === null);

  // Sum all debt payments per sale (all-time) to compute true paid & remaining balance per sale
  const allPaymentsBySaleId = new Map<string, number>();
  for (const payment of allActivePayments) {
    allPaymentsBySaleId.set(
      payment.sale_id,
      roundMoney((allPaymentsBySaleId.get(payment.sale_id) ?? 0) + payment.amount),
    );
  }

  // 1. Sales within date range & category scope
  const salesInRange = allActiveSales
    .filter((sale) => {
      if (sale.sale_date < startDate || sale.sale_date > endDate) {
        return false;
      }
      if (scopedCategoryId && sale.category_id !== scopedCategoryId) {
        return false;
      }
      return true;
    })
    .sort((a, b) => a.sale_date.localeCompare(b.sale_date) || a.created_at.localeCompare(b.created_at));

  const salesRows: SaleBreakdownRow[] = salesInRange.map((sale) => {
    const category = categoryById.get(sale.category_id);
    const activity = sale.activity_id ? activityById.get(sale.activity_id) : undefined;
    const product = sale.product_id ? productById.get(sale.product_id) : undefined;
    const categoryActivityLabel = activity
      ? `${category?.name ?? 'Farm'} / ${activity.name}`
      : (category?.name ?? 'Farm');
    const productLabel = product?.name ?? 'Farm Sale';
    const unitSuffix = product?.unit ? ` ${product.unit}` : '';
    const quantityLabel = `${formatPdfNumber(sale.quantity)}${unitSuffix}`;
    const cashPaidTotal = roundMoney(
      sale.amount_paid + (allPaymentsBySaleId.get(sale.id) ?? 0),
    );
    const remaining = roundMoney(sale.total_amount - cashPaidTotal);
    const statusLabel: SaleBreakdownRow['statusLabel'] =
      sale.payment_status === 'paid' || remaining <= 0
        ? 'Paid'
        : cashPaidTotal > 0 || sale.payment_status === 'partial'
          ? 'Partial'
          : 'Unpaid';

    return {
      sale,
      categoryActivityLabel,
      productLabel,
      quantityLabel,
      cashPaidTotal,
      statusLabel,
    };
  });

  const totalSalesValue = roundMoney(
    salesInRange.reduce((sum, sale) => sum + sale.total_amount, 0),
  );
  const upfrontSalesCash = roundMoney(
    salesInRange.reduce((sum, sale) => sum + sale.amount_paid, 0),
  );

  // Debt repayments received inside startDate..endDate (respecting category scope via parent sale)
  const debtRepaymentsInRange = roundMoney(
    allActivePayments.reduce((sum, payment) => {
      if (payment.payment_date < startDate || payment.payment_date > endDate) {
        return sum;
      }
      if (scopedCategoryId) {
        const parentSale = saleById.get(payment.sale_id);
        if (!parentSale || parentSale.category_id !== scopedCategoryId) {
          return sum;
        }
      }
      return sum + payment.amount;
    }, 0),
  );

  const cashCollected = roundMoney(upfrontSalesCash + debtRepaymentsInRange);

  // 2. Active Debtors Ledger (current outstanding balances across unpaid/partial sales in category scope)
  const debtorMap = new Map<string, DebtorLedgerRow>();
  for (const sale of allActiveSales) {
    if (scopedCategoryId && sale.category_id !== scopedCategoryId) {
      continue;
    }
    if (sale.payment_status === 'paid') {
      continue;
    }
    const totalPaidForSale = sale.amount_paid + (allPaymentsBySaleId.get(sale.id) ?? 0);
    const remaining = roundMoney(sale.total_amount - totalPaidForSale);
    if (remaining <= 0) {
      continue;
    }

    const customer = sale.customer_id ? customerById.get(sale.customer_id) : undefined;
    const key = customer ? customer.id : '__unassigned__';
    const existing = debtorMap.get(key);
    if (existing) {
      existing.unpaidSalesCount += 1;
      existing.remainingBalance = roundMoney(existing.remainingBalance + remaining);
    } else {
      debtorMap.set(key, {
        customerId: customer?.id ?? null,
        customerName: customer?.name ?? 'Walk-in / Unassigned',
        phone: customer?.phone?.trim() || '-',
        unpaidSalesCount: 1,
        remainingBalance: remaining,
      });
    }
  }

  const debtorRows = Array.from(debtorMap.values()).sort(
    (a, b) => b.remainingBalance - a.remainingBalance || a.customerName.localeCompare(b.customerName),
  );
  const totalOutstandingDebt = roundMoney(
    debtorRows.reduce((sum, row) => sum + row.remainingBalance, 0),
  );

  // 3. Expenses in range & category scope
  const expensesInRange = allActiveExpenses
    .filter((expense) => {
      if (expense.expense_date < startDate || expense.expense_date > endDate) {
        return false;
      }
      if (scopedCategoryId) {
        const expenseCategoryFromActivity = expense.activity_id
          ? activityCategoryMap.get(expense.activity_id)
          : undefined;
        const expenseCategoryFromBudget = expense.budget_id
          ? budgetById.get(expense.budget_id)?.category_id ?? undefined
          : undefined;
        const resolvedCategoryId = expenseCategoryFromActivity ?? expenseCategoryFromBudget;
        if (resolvedCategoryId !== scopedCategoryId) {
          return false;
        }
      }
      return true;
    })
    .sort(
      (a, b) =>
        a.expense_date.localeCompare(b.expense_date) || a.created_at.localeCompare(b.created_at),
    );

  const totalExpenses = roundMoney(
    expensesInRange.reduce((sum, expense) => sum + expense.amount, 0),
  );

  // 4. Budgets overlapping the selected date range (and matching category scope)
  const matchingBudgets = allActiveBudgets
    .filter((budget) => {
      const overlapsRange = budget.start_date <= endDate && budget.end_date >= startDate;
      if (!overlapsRange) {
        return false;
      }
      if (scopedCategoryId) {
        const budgetCategory =
          budget.category_id ??
          (budget.activity_id ? activityCategoryMap.get(budget.activity_id) ?? null : null);
        return budgetCategory === scopedCategoryId;
      }
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));

  const budgetRows: BudgetProgressRow[] = matchingBudgets.map((budget) => {
    const status = evaluateBudgetStatus(budget, allActiveExpenses, activityCategoryMap);
    const activity = budget.activity_id ? activityById.get(budget.activity_id) : undefined;
    const category = budget.category_id ? categoryById.get(budget.category_id) : undefined;
    const scopeName = activity
      ? activity.name
      : category
        ? category.name
        : 'Whole Farm';
    const scopeLabel = `${scopeName} (${budget.start_date} to ${budget.end_date})`;
    return { budget, scopeLabel, status };
  });

  // 5. Losses in range & category scope
  const lossesInRange = allActiveLosses
    .filter((loss) => {
      if (loss.loss_date < startDate || loss.loss_date > endDate) {
        return false;
      }
      if (scopedCategoryId) {
        const lossCategoryId = loss.activity_id
          ? activityCategoryMap.get(loss.activity_id)
          : undefined;
        if (lossCategoryId !== scopedCategoryId) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => a.loss_date.localeCompare(b.loss_date) || a.created_at.localeCompare(b.created_at));

  const estimatedLosses = roundMoney(
    lossesInRange.reduce((sum, loss) => sum + loss.estimated_value, 0),
  );

  // 6. Upcoming / overdue incomplete reminders (filtered by category scope if active)
  const upcomingReminders = allActiveReminders
    .filter((reminder) => {
      if (reminder.is_completed) {
        return false;
      }
      if (scopedCategoryId) {
        const reminderCategoryId = reminder.activity_id
          ? activityCategoryMap.get(reminder.activity_id)
          : undefined;
        if (reminderCategoryId !== scopedCategoryId) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => a.due_at.localeCompare(b.due_at));

  const netCashFlow = roundMoney(cashCollected - totalExpenses);

  const profile = inputs.profile;
  const farmName = profile?.farm_name?.trim() || 'My Farm';
  const ownerName = profile?.full_name?.trim() || profile?.email?.trim() || 'Farm Owner';
  const currency = normalizeCurrencyCode(profile?.currency);

  return {
    farmName,
    ownerName,
    currency,
    startDate,
    endDate,
    categoryScopeLabel: scopedCategory ? scopedCategory.name : 'All Categories',
    generatedAt: new Date(),
    summary: {
      totalSalesValue,
      upfrontSalesCash,
      debtRepaymentsInRange,
      cashCollected,
      totalOutstandingDebt,
      totalExpenses,
      estimatedLosses,
      netCashFlow,
      salesCount: salesRows.length,
      expensesCount: expensesInRange.length,
      activeDebtorsCount: debtorRows.length,
      lossesCount: lossesInRange.length,
      budgetsCount: budgetRows.length,
      remindersCount: upcomingReminders.length,
    },
    salesRows,
    debtorRows,
    expenses: expensesInRange,
    budgetRows,
    losses: lossesInRange,
    reminders: upcomingReminders,
    activityById,
    categoryById,
  };
}

/**
 * Loads all needed local Dexie tables for the user with zero network calls.
 */
export async function gatherFarmReportData(options: FarmReportOptions): Promise<FarmReportData> {
  const { userId, startDate, endDate, categoryId } = options;
  if (!startDate || !endDate) {
    throw new Error('Start date and end date are required to generate the report.');
  }
  if (endDate < startDate) {
    throw new Error('End date must be on or after the start date.');
  }

  const [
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
  ] = await Promise.all([
    db.profiles.get(userId),
    db.categories
      .where('user_id')
      .equals(userId)
      .filter((c) => c.deleted_at === null)
      .toArray(),
    db.activities
      .where('user_id')
      .equals(userId)
      .filter((a) => a.deleted_at === null)
      .toArray(),
    db.products
      .where('user_id')
      .equals(userId)
      .filter((p) => p.deleted_at === null)
      .toArray(),
    db.customers
      .where('user_id')
      .equals(userId)
      .filter((c) => c.deleted_at === null)
      .toArray(),
    db.sales
      .where('user_id')
      .equals(userId)
      .filter((s) => s.deleted_at === null)
      .toArray(),
    db.debt_payments
      .where('user_id')
      .equals(userId)
      .filter((p) => p.deleted_at === null)
      .toArray(),
    db.expenses
      .where('user_id')
      .equals(userId)
      .filter((e) => e.deleted_at === null)
      .toArray(),
    db.budgets
      .where('user_id')
      .equals(userId)
      .filter((b) => b.deleted_at === null)
      .toArray(),
    db.losses
      .where('user_id')
      .equals(userId)
      .filter((l) => l.deleted_at === null)
      .toArray(),
    db.reminders
      .where('user_id')
      .equals(userId)
      .filter((r) => r.deleted_at === null)
      .toArray(),
  ]);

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
}

function getAfterTableY(doc: JsPdfWithAutoTable, fallbackY: number): number {
  const finalY = doc.lastAutoTable?.finalY;
  return typeof finalY === 'number' ? finalY : fallbackY;
}

function ensureVerticalSpace(doc: jsPDF, currentY: number, neededHeight: number): number {
  const pageHeight = doc.internal.pageSize.getHeight();
  if (currentY + neededHeight > pageHeight - PAGE_MARGIN_BOTTOM) {
    doc.addPage();
    return PAGE_MARGIN_TOP;
  }
  return currentY;
}

function drawSectionHeading(doc: jsPDF, title: string, y: number, subtitle?: string): number {
  const safeY = ensureVerticalSpace(doc, y, subtitle ? 20 : 14);
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFillColor(...COLOR_EMERALD_ACCENT);
  doc.rect(PAGE_MARGIN_X, safeY - 3.5, 2.5, 5.2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(...COLOR_SLATE_DARK);
  doc.text(title, PAGE_MARGIN_X + 5, safeY + 0.5);

  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.25);
  doc.line(PAGE_MARGIN_X, safeY + 3, pageWidth - PAGE_MARGIN_X, safeY + 3);

  if (subtitle) {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(...COLOR_SLATE_MUTED);
    doc.text(subtitle, PAGE_MARGIN_X, safeY + 7.5);
    return safeY + 10.5;
  }

  return safeY + 6.5;
}

function drawEmptyNotice(doc: jsPDF, message: string, y: number): number {
  const safeY = ensureVerticalSpace(doc, y, 12);
  const pageWidth = doc.internal.pageSize.getWidth();
  const boxWidth = pageWidth - PAGE_MARGIN_X * 2;

  doc.setFillColor(...COLOR_ROW_ALT);
  doc.setDrawColor(...COLOR_BORDER);
  doc.setLineWidth(0.2);
  doc.roundedRect(PAGE_MARGIN_X, safeY, boxWidth, 9.5, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'italic');
  doc.setFontSize(9);
  doc.setTextColor(...COLOR_SLATE_MUTED);
  doc.text(message, PAGE_MARGIN_X + 4, safeY + 6);

  return safeY + 13.5;
}

/**
 * Generates an A4 print-ready Farm Report jsPDF instance 100% offline from local Dexie tables.
 * Returns `{ doc, filename, summary }` for browser download or Capacitor native share (Milestone 8B).
 */
export async function buildFarmReportPdf(
  options: FarmReportOptions,
): Promise<BuiltFarmReportPdf> {
  const data = await gatherFarmReportData(options);
  const [{ jsPDF: JsPdfCtor }, { default: autoTable }] = await Promise.all([
    import('jspdf'),
    import('jspdf-autotable'),
  ]);
  const doc = new JsPdfCtor({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  }) as JsPdfWithAutoTable;

  const pageWidth = doc.internal.pageSize.getWidth();
  const contentWidth = pageWidth - PAGE_MARGIN_X * 2;
  const currency = data.currency;

  // 1. Report Header Banner
  const bannerHeight = 32;
  doc.setFillColor(...COLOR_EMERALD_DARK);
  doc.rect(0, 0, pageWidth, bannerHeight, 'F');

  doc.setFillColor(...COLOR_EMERALD_ACCENT);
  doc.rect(0, bannerHeight, pageWidth, 1.6, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(255, 255, 255);
  doc.text(data.farmName, PAGE_MARGIN_X, 13.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(209, 250, 229);
  doc.text('Farm Financial & Operations Report', PAGE_MARGIN_X, 20);

  doc.setFontSize(8.5);
  doc.setTextColor(236, 253, 245);
  doc.text(`Owner: ${data.ownerName}`, PAGE_MARGIN_X, 26.5);

  // Right-aligned metadata in header
  const rangeText = `${formatIsoDateLabel(data.startDate)} - ${formatIsoDateLabel(data.endDate)}`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(255, 255, 255);
  doc.text(rangeText, pageWidth - PAGE_MARGIN_X, 13.5, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(209, 250, 229);
  doc.text(`Category: ${data.categoryScopeLabel}`, pageWidth - PAGE_MARGIN_X, 20, {
    align: 'right',
  });
  doc.text(
    `Generated: ${formatGeneratedTimestamp(data.generatedAt)}`,
    pageWidth - PAGE_MARGIN_X,
    26.5,
    { align: 'right' },
  );

  let y = bannerHeight + 10;

  // 2. Financial Summary Box / Table
  y = drawSectionHeading(
    doc,
    'Financial Summary',
    y,
    `Currency: ${currency} | Period: ${data.startDate} to ${data.endDate} | Scope: ${data.categoryScopeLabel}`,
  );

  const cashFlowIsPositive = data.summary.netCashFlow >= 0;
  const summaryRows: RowInput[] = [
    [
      'Total Sales Value',
      `${data.summary.salesCount} ${data.summary.salesCount === 1 ? 'sale' : 'sales'} recorded in range`,
      formatPdfCurrency(data.summary.totalSalesValue, currency),
    ],
    [
      'Cash Collected',
      `Upfront sales (${formatPdfCurrency(data.summary.upfrontSalesCash, currency)}) + debt repayments (${formatPdfCurrency(data.summary.debtRepaymentsInRange, currency)})`,
      formatPdfCurrency(data.summary.cashCollected, currency),
    ],
    [
      'Total Outstanding Debt',
      `${data.summary.activeDebtorsCount} active ${data.summary.activeDebtorsCount === 1 ? 'debtor' : 'debtors'} with open balance`,
      formatPdfCurrency(data.summary.totalOutstandingDebt, currency),
    ],
    [
      'Total Expenses',
      `${data.summary.expensesCount} ${data.summary.expensesCount === 1 ? 'expense' : 'expenses'} recorded in range`,
      formatPdfCurrency(data.summary.totalExpenses, currency),
    ],
    [
      'Estimated Losses',
      `${data.summary.lossesCount} non-cash ${data.summary.lossesCount === 1 ? 'loss' : 'losses'} logged in range`,
      formatPdfCurrency(data.summary.estimatedLosses, currency),
    ],
    [
      {
        content: 'Net Cash Flow (Cash Collected - Expenses)',
        styles: {
          fontStyle: 'bold',
          fillColor: COLOR_EMERALD_TINT,
          textColor: COLOR_SLATE_DARK,
        },
      },
      {
        content: cashFlowIsPositive ? 'Positive net cash position' : 'Expenses exceed cash collected',
        styles: {
          fontStyle: 'bold',
          fillColor: COLOR_EMERALD_TINT,
          textColor: cashFlowIsPositive ? COLOR_EMERALD_DARK : COLOR_ROSE,
        },
      },
      {
        content: formatPdfCurrency(data.summary.netCashFlow, currency),
        styles: {
          fontStyle: 'bold',
          halign: 'right',
          fillColor: COLOR_EMERALD_TINT,
          textColor: cashFlowIsPositive ? COLOR_EMERALD_DARK : COLOR_ROSE,
        },
      },
    ],
  ];

  autoTable(doc, {
    startY: y,
    margin: { left: PAGE_MARGIN_X, right: PAGE_MARGIN_X, bottom: PAGE_MARGIN_BOTTOM },
    head: [['Metric', 'Details', `Amount (${currency})`]],
    body: summaryRows,
    theme: 'grid',
    headStyles: {
      fillColor: COLOR_EMERALD_DARK,
      textColor: 255,
      fontStyle: 'bold',
      fontSize: 9,
      cellPadding: 2.8,
    },
    bodyStyles: {
      fontSize: 9,
      textColor: COLOR_SLATE_DARK,
      cellPadding: 2.6,
      lineColor: COLOR_BORDER,
      lineWidth: 0.2,
    },
    alternateRowStyles: {
      fillColor: COLOR_ROW_ALT,
    },
    columnStyles: {
      0: { cellWidth: 58, fontStyle: 'bold' },
      1: { cellWidth: contentWidth - 102, textColor: COLOR_SLATE_MUTED },
      2: { cellWidth: 44, halign: 'right', fontStyle: 'bold' },
    },
  });

  y = getAfterTableY(doc, y) + 9;

  // 3. Sales Breakdown Table
  y = drawSectionHeading(
    doc,
    'Sales Breakdown',
    y,
    data.salesRows.length > 0
      ? `${data.salesRows.length} ${data.salesRows.length === 1 ? 'sale' : 'sales'} in selected period`
      : undefined,
  );

  if (data.salesRows.length === 0) {
    y = drawEmptyNotice(doc, 'No sales recorded for the selected date range and category.', y);
  } else {
    const totalCashPaidAcrossRows = roundMoney(
      data.salesRows.reduce((sum, row) => sum + row.cashPaidTotal, 0),
    );
    const salesBody: RowInput[] = data.salesRows.map((row) => [
      row.sale.sale_date,
      row.categoryActivityLabel,
      row.productLabel,
      row.quantityLabel,
      formatPdfCurrency(row.sale.unit_price, currency),
      formatPdfCurrency(row.sale.total_amount, currency),
      formatPdfCurrency(row.cashPaidTotal, currency),
      {
        content: row.statusLabel,
        styles: {
          fontStyle: 'bold',
          halign: 'center',
          textColor:
            row.statusLabel === 'Paid'
              ? COLOR_EMERALD_DARK
              : row.statusLabel === 'Partial'
                ? COLOR_AMBER
                : COLOR_ROSE,
        },
      },
    ]);

    autoTable(doc, {
      startY: y,
      margin: { left: PAGE_MARGIN_X, right: PAGE_MARGIN_X, bottom: PAGE_MARGIN_BOTTOM },
      head: [['Date', 'Category / Activity', 'Product', 'Qty', 'Unit Price', 'Total', 'Cash Paid', 'Status']],
      body: salesBody,
      foot: [
        [
          'Total',
          '',
          `${data.salesRows.length} items`,
          '',
          '',
          formatPdfCurrency(data.summary.totalSalesValue, currency),
          formatPdfCurrency(totalCashPaidAcrossRows, currency),
          '',
        ],
      ],
      theme: 'striped',
      headStyles: {
        fillColor: COLOR_EMERALD_DARK,
        textColor: 255,
        fontStyle: 'bold',
        fontSize: 8,
        cellPadding: 2.2,
      },
      bodyStyles: {
        fontSize: 8,
        textColor: COLOR_SLATE_DARK,
        cellPadding: 2,
      },
      footStyles: {
        fillColor: COLOR_EMERALD_TINT,
        textColor: COLOR_SLATE_DARK,
        fontStyle: 'bold',
        fontSize: 8,
        cellPadding: 2.2,
      },
      alternateRowStyles: {
        fillColor: COLOR_ROW_ALT,
      },
      columnStyles: {
        0: { cellWidth: 19 },
        1: { cellWidth: 32 },
        2: { cellWidth: 26 },
        3: { cellWidth: 19 },
        4: { cellWidth: 23, halign: 'right' },
        5: { cellWidth: 24, halign: 'right' },
        6: { cellWidth: 24, halign: 'right' },
        7: { cellWidth: 15, halign: 'center' },
      },
    });

    y = getAfterTableY(doc, y) + 9;
  }

  // 4. Active Debtors Ledger
  y = drawSectionHeading(
    doc,
    'Active Debtors Ledger',
    y,
    data.debtorRows.length > 0
      ? `${data.debtorRows.length} active ${data.debtorRows.length === 1 ? 'debtor' : 'debtors'} with outstanding credit balances`
      : undefined,
  );

  if (data.debtorRows.length === 0) {
    y = drawEmptyNotice(doc, 'No active debtor balances outstanding for this scope.', y);
  } else {
    const debtorBody: RowInput[] = data.debtorRows.map((row) => [
      row.customerName,
      row.phone,
      String(row.unpaidSalesCount),
      {
        content: formatPdfCurrency(row.remainingBalance, currency),
        styles: { fontStyle: 'bold', halign: 'right', textColor: COLOR_ROSE },
      },
    ]);

    autoTable(doc, {
      startY: y,
      margin: { left: PAGE_MARGIN_X, right: PAGE_MARGIN_X, bottom: PAGE_MARGIN_BOTTOM },
      head: [['Customer Name', 'Phone', 'Unpaid / Partial Sales', 'Remaining Balance']],
      body: debtorBody,
      foot: [
        [
          'Total Outstanding',
          '',
          String(data.debtorRows.reduce((sum, r) => sum + r.unpaidSalesCount, 0)),
          formatPdfCurrency(data.summary.totalOutstandingDebt, currency),
        ],
      ],
      theme: 'striped',
      headStyles: {
        fillColor: COLOR_EMERALD_DARK,
        textColor: 255,
        fontStyle: 'bold',
        fontSize: 8.5,
        cellPadding: 2.4,
      },
      bodyStyles: {
        fontSize: 8.5,
        textColor: COLOR_SLATE_DARK,
        cellPadding: 2.2,
      },
      footStyles: {
        fillColor: COLOR_EMERALD_TINT,
        textColor: COLOR_SLATE_DARK,
        fontStyle: 'bold',
        fontSize: 8.5,
        cellPadding: 2.4,
      },
      alternateRowStyles: {
        fillColor: COLOR_ROW_ALT,
      },
      columnStyles: {
        0: { cellWidth: 64, fontStyle: 'bold' },
        1: { cellWidth: 42 },
        2: { cellWidth: 34, halign: 'center' },
        3: { cellWidth: contentWidth - 140, halign: 'right' },
      },
    });

    y = getAfterTableY(doc, y) + 9;
  }

  // 5. Expenses & Budgets
  y = drawSectionHeading(
    doc,
    'Expenses & Budgets',
    y,
    data.expenses.length > 0 || data.budgetRows.length > 0
      ? `${data.expenses.length} ${data.expenses.length === 1 ? 'expense' : 'expenses'} | ${data.budgetRows.length} active ${data.budgetRows.length === 1 ? 'budget' : 'budgets'}`
      : undefined,
  );

  if (data.expenses.length === 0) {
    y = drawEmptyNotice(doc, 'No expenses recorded for the selected date range and category.', y);
  } else {
    const expenseBody: RowInput[] = data.expenses.map((expense) => {
      const activity = expense.activity_id ? data.activityById.get(expense.activity_id) : undefined;
      return [
        expense.expense_date,
        activity?.name ?? 'General Farm',
        expense.title,
        formatPdfCurrency(expense.amount, currency),
      ];
    });

    autoTable(doc, {
      startY: y,
      margin: { left: PAGE_MARGIN_X, right: PAGE_MARGIN_X, bottom: PAGE_MARGIN_BOTTOM },
      head: [['Date', 'Activity', 'Title', 'Amount']],
      body: expenseBody,
      foot: [
        [
          'Total Expenses',
          '',
          `${data.expenses.length} ${data.expenses.length === 1 ? 'entry' : 'entries'}`,
          formatPdfCurrency(data.summary.totalExpenses, currency),
        ],
      ],
      theme: 'striped',
      headStyles: {
        fillColor: COLOR_EMERALD_DARK,
        textColor: 255,
        fontStyle: 'bold',
        fontSize: 8.5,
        cellPadding: 2.4,
      },
      bodyStyles: {
        fontSize: 8.5,
        textColor: COLOR_SLATE_DARK,
        cellPadding: 2.2,
      },
      footStyles: {
        fillColor: COLOR_EMERALD_TINT,
        textColor: COLOR_SLATE_DARK,
        fontStyle: 'bold',
        fontSize: 8.5,
        cellPadding: 2.4,
      },
      alternateRowStyles: {
        fillColor: COLOR_ROW_ALT,
      },
      columnStyles: {
        0: { cellWidth: 24 },
        1: { cellWidth: 42 },
        2: { cellWidth: contentWidth - 106 },
        3: { cellWidth: 40, halign: 'right', fontStyle: 'bold' },
      },
    });

    y = getAfterTableY(doc, y) + 7;
  }

  if (data.budgetRows.length > 0) {
    y = ensureVerticalSpace(doc, y, 22);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(...COLOR_SLATE_DARK);
    doc.text('Active Budget Progress', PAGE_MARGIN_X, y);
    y += 3;

    const budgetBody: RowInput[] = data.budgetRows.map((row) => {
      const statusText =
        row.status.level === 'exceeded'
          ? 'OVER BUDGET'
          : row.status.level === 'warning'
            ? `Near Limit (${row.status.pct}%)`
            : `On Track (${row.status.pct}%)`;

      const statusColor =
        row.status.level === 'exceeded'
          ? COLOR_ROSE
          : row.status.level === 'warning'
            ? COLOR_AMBER
            : COLOR_EMERALD_DARK;

      return [
        row.budget.name,
        row.scopeLabel,
        `${formatPdfCurrency(row.status.spent, currency)} / ${formatPdfCurrency(row.status.limit, currency)}`,
        {
          content: statusText,
          styles: { fontStyle: 'bold', halign: 'center', textColor: statusColor },
        },
      ];
    });

    autoTable(doc, {
      startY: y,
      margin: { left: PAGE_MARGIN_X, right: PAGE_MARGIN_X, bottom: PAGE_MARGIN_BOTTOM },
      head: [['Budget', 'Scope & Period', 'Spent / Limit', 'Status']],
      body: budgetBody,
      theme: 'grid',
      headStyles: {
        fillColor: [30, 41, 59],
        textColor: 255,
        fontStyle: 'bold',
        fontSize: 8.5,
        cellPadding: 2.4,
      },
      bodyStyles: {
        fontSize: 8.5,
        textColor: COLOR_SLATE_DARK,
        cellPadding: 2.2,
        lineColor: COLOR_BORDER,
        lineWidth: 0.2,
      },
      alternateRowStyles: {
        fillColor: COLOR_ROW_ALT,
      },
      columnStyles: {
        0: { cellWidth: 40, fontStyle: 'bold' },
        1: { cellWidth: 56 },
        2: { cellWidth: 54, halign: 'right' },
        3: { cellWidth: contentWidth - 150, halign: 'center' },
      },
    });

    y = getAfterTableY(doc, y) + 9;
  }

  // 6. Appendix: Losses & Upcoming Reminders (included cleanly when records exist)
  if (data.losses.length > 0 || data.reminders.length > 0) {
    y = drawSectionHeading(doc, 'Appendix: Losses & Upcoming Reminders', y);

    if (data.losses.length > 0) {
      y = ensureVerticalSpace(doc, y, 20);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...COLOR_SLATE_DARK);
      doc.text('Recorded Non-Cash Losses', PAGE_MARGIN_X, y);
      y += 3;

      const lossBody: RowInput[] = data.losses.map((loss) => {
        const activity = loss.activity_id ? data.activityById.get(loss.activity_id) : undefined;
        return [
          loss.loss_date,
          activity?.name ?? 'General Farm',
          loss.reason,
          loss.quantity !== null ? formatPdfNumber(loss.quantity) : '-',
          formatPdfCurrency(loss.estimated_value, currency),
          loss.notes ?? '-',
        ];
      });

      autoTable(doc, {
        startY: y,
        margin: { left: PAGE_MARGIN_X, right: PAGE_MARGIN_X, bottom: PAGE_MARGIN_BOTTOM },
        head: [['Date', 'Activity', 'Reason', 'Qty', 'Est. Value', 'Notes']],
        body: lossBody,
        foot: [
          [
            'Total Losses',
            '',
            `${data.losses.length} ${data.losses.length === 1 ? 'record' : 'records'}`,
            '',
            formatPdfCurrency(data.summary.estimatedLosses, currency),
            '',
          ],
        ],
        theme: 'striped',
        headStyles: {
          fillColor: COLOR_EMERALD_DARK,
          textColor: 255,
          fontStyle: 'bold',
          fontSize: 8,
          cellPadding: 2.2,
        },
        bodyStyles: {
          fontSize: 8,
          textColor: COLOR_SLATE_DARK,
          cellPadding: 2,
        },
        footStyles: {
          fillColor: COLOR_EMERALD_TINT,
          textColor: COLOR_SLATE_DARK,
          fontStyle: 'bold',
          fontSize: 8,
          cellPadding: 2.2,
        },
        alternateRowStyles: {
          fillColor: COLOR_ROW_ALT,
        },
        columnStyles: {
          0: { cellWidth: 21 },
          1: { cellWidth: 30 },
          2: { cellWidth: 36, fontStyle: 'bold' },
          3: { cellWidth: 15, halign: 'right' },
          4: { cellWidth: 32, halign: 'right' },
          5: { cellWidth: contentWidth - 134 },
        },
      });

      y = getAfterTableY(doc, y) + 7;
    }

    if (data.reminders.length > 0) {
      y = ensureVerticalSpace(doc, y, 20);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(...COLOR_SLATE_DARK);
      doc.text('Upcoming & Overdue Reminders', PAGE_MARGIN_X, y);
      y += 3;

      const nowMs = Date.now();
      const reminderBody: RowInput[] = data.reminders.map((reminder) => {
        const activity = reminder.activity_id
          ? data.activityById.get(reminder.activity_id)
          : undefined;
        const dueMs = new Date(reminder.due_at).getTime();
        const isOverdue = !Number.isNaN(dueMs) && dueMs < nowMs;
        const details = reminder.instructions
          ? `${reminder.title} - ${reminder.instructions}`
          : reminder.title;

        return [
          formatReminderDueDate(reminder.due_at),
          {
            content: isOverdue ? 'OVERDUE' : 'Upcoming',
            styles: {
              fontStyle: 'bold',
              halign: 'center',
              textColor: isOverdue ? COLOR_ROSE : COLOR_EMERALD_DARK,
            },
          },
          capitalize(reminder.reminder_type),
          activity?.name ?? 'General Farm',
          details,
        ];
      });

      autoTable(doc, {
        startY: y,
        margin: { left: PAGE_MARGIN_X, right: PAGE_MARGIN_X, bottom: PAGE_MARGIN_BOTTOM },
        head: [['Due Date', 'Status', 'Type', 'Activity', 'Task & Instructions']],
        body: reminderBody,
        theme: 'striped',
        headStyles: {
          fillColor: [30, 41, 59],
          textColor: 255,
          fontStyle: 'bold',
          fontSize: 8,
          cellPadding: 2.2,
        },
        bodyStyles: {
          fontSize: 8,
          textColor: COLOR_SLATE_DARK,
          cellPadding: 2,
        },
        alternateRowStyles: {
          fillColor: COLOR_ROW_ALT,
        },
        columnStyles: {
          0: { cellWidth: 25 },
          1: { cellWidth: 22, halign: 'center' },
          2: { cellWidth: 22 },
          3: { cellWidth: 32 },
          4: { cellWidth: contentWidth - 101 },
        },
      });
    }
  }

  // Running footer across every page
  const pageCount = doc.getNumberOfPages();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let page = 1; page <= pageCount; page += 1) {
    doc.setPage(page);
    doc.setDrawColor(...COLOR_BORDER);
    doc.setLineWidth(0.2);
    doc.line(PAGE_MARGIN_X, pageHeight - 12, pageWidth - PAGE_MARGIN_X, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(...COLOR_SLATE_MUTED);
    doc.text(`${data.farmName} - Offline Farm Report`, PAGE_MARGIN_X, pageHeight - 7.5);
    doc.text(`Page ${page} of ${pageCount}`, pageWidth - PAGE_MARGIN_X, pageHeight - 7.5, {
      align: 'right',
    });
  }

  const filename = `farm-report-${getLocalDateIso(data.generatedAt)}.pdf`;
  return {
    doc,
    filename,
    summary: data.summary,
  };
}

/**
 * Generates the offline PDF report and triggers a browser file download as `farm-report-YYYY-MM-DD.pdf`.
 */
export async function downloadFarmReportPdf(
  options: FarmReportOptions,
): Promise<{ filename: string; summary: FarmReportSummary }> {
  const { doc, filename, summary } = await buildFarmReportPdf(options);
  if (Capacitor.isNativePlatform()) {
    const dataUri = doc.output('datauristring');
    const data = dataUri.slice(dataUri.indexOf('base64,') + 'base64,'.length);
    const { uri } = await Filesystem.writeFile({
      path: filename,
      data,
      directory: Directory.Cache,
    });
    await Share.share({
      title: filename,
      dialogTitle: 'Share farm report',
      files: [uri],
    });
  } else {
    doc.save(filename);
  }
  return { filename, summary };
}

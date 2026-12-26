import {
  db,
  enqueueSync,
  type Budget,
  type BudgetPeriodType,
  type Expense,
  type Loss,
  type Reminder,
  type ReminderType,
} from './db';
import { supabase } from './supabase';
import { syncAll } from './sync';
import { cancelReminderNotification, scheduleReminderNotification } from './notifications';

const REMINDER_PHOTO_BUCKET = 'reminder-photos';
const MAX_PHOTO_DIMENSION = 1024;
const PHOTO_JPEG_QUALITY = 0.82;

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

function roundMoney(value: number): number {
  return Math.round(value * 100) / 100;
}

export interface BudgetAlertStatus {
  level: 'ok' | 'warning' | 'exceeded';
  budgetId: string;
  budgetName: string;
  spent: number;
  limit: number;
  pct: number;
  thresholdPct: number;
}

export interface CreateBudgetInput {
  name: string;
  category_id?: string | null;
  activity_id?: string | null;
  period_type: BudgetPeriodType;
  start_date: string;
  end_date: string;
  limit_amount: number;
  alert_threshold_pct?: number;
}

export interface RecordExpenseInput {
  activity_id?: string | null;
  budget_id?: string | null;
  expense_date: string;
  title: string;
  amount: number;
  notes?: string | null;
}

export interface RecordLossInput {
  activity_id?: string | null;
  loss_date: string;
  reason: string;
  quantity?: number | null;
  estimated_value: number;
  notes?: string | null;
}

export interface CreateReminderInput {
  activity_id?: string | null;
  title: string;
  reminder_type: ReminderType;
  due_at: string;
  recurrence_days?: number | null;
  instructions?: string | null;
  photoFile?: File | Blob | null;
}

export function expenseMatchesBudget(
  expense: Expense,
  budget: Budget,
  activityCategoryMap: ReadonlyMap<string, string>,
): boolean {
  if (expense.deleted_at !== null) {
    return false;
  }
  if (expense.budget_id === budget.id) {
    return true;
  }
  if (expense.budget_id !== null) {
    return false;
  }
  if (expense.expense_date < budget.start_date || expense.expense_date > budget.end_date) {
    return false;
  }
  if (budget.activity_id) {
    return expense.activity_id === budget.activity_id;
  }
  if (budget.category_id) {
    return (
      expense.activity_id !== null &&
      activityCategoryMap.get(expense.activity_id) === budget.category_id
    );
  }
  return true;
}

export function evaluateBudgetStatus(
  budget: Budget,
  expenses: ReadonlyArray<Expense>,
  activityCategoryMap: ReadonlyMap<string, string>,
): BudgetAlertStatus {
  const spent = roundMoney(
    expenses.reduce(
      (sum, expense) =>
        expenseMatchesBudget(expense, budget, activityCategoryMap) ? sum + expense.amount : sum,
      0,
    ),
  );
  const limit = budget.limit_amount;
  const thresholdPct = Number.isFinite(budget.alert_threshold_pct)
    ? budget.alert_threshold_pct
    : 80;
  const rawPct = limit > 0 ? (spent / limit) * 100 : 0;
  const pct = Math.round(rawPct);

  let level: BudgetAlertStatus['level'] = 'ok';
  if (limit > 0 && spent >= limit) {
    level = 'exceeded';
  } else if (limit > 0 && rawPct >= thresholdPct) {
    level = 'warning';
  }

  return {
    level,
    budgetId: budget.id,
    budgetName: budget.name,
    spent,
    limit,
    pct,
    thresholdPct,
  };
}

export function findMatchingActiveBudget(
  budgets: ReadonlyArray<Budget>,
  expenseDate: string,
  activityId: string | null,
  activityCategoryMap: ReadonlyMap<string, string>,
): Budget | null {
  const activeInWindow = budgets.filter(
    (budget) =>
      budget.deleted_at === null &&
      budget.start_date <= expenseDate &&
      expenseDate <= budget.end_date,
  );

  if (activeInWindow.length === 0) {
    return null;
  }

  if (activityId) {
    const byActivity = activeInWindow.find((budget) => budget.activity_id === activityId);
    if (byActivity) {
      return byActivity;
    }

    const categoryId = activityCategoryMap.get(activityId);
    if (categoryId) {
      const byCategory = activeInWindow.find(
        (budget) => budget.category_id === categoryId && budget.activity_id === null,
      );
      if (byCategory) {
        return byCategory;
      }
    }
  }

  const farmWide = activeInWindow.find(
    (budget) => budget.category_id === null && budget.activity_id === null,
  );
  return farmWide ?? null;
}

function sendBudgetWebNotification(alert: BudgetAlertStatus): void {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return;
  }
  if (Notification.permission !== 'granted') {
    return;
  }
  if (alert.level === 'ok') {
    return;
  }

  const title =
    alert.level === 'exceeded'
      ? `Budget Exceeded: ${alert.budgetName}`
      : `Budget Warning (${alert.pct}%): ${alert.budgetName}`;
  const body =
    alert.level === 'exceeded'
      ? `Spent ${alert.spent.toLocaleString()} of ${alert.limit.toLocaleString()} (${alert.pct}%).`
      : `You have used ${alert.pct}% (${alert.spent.toLocaleString()} / ${alert.limit.toLocaleString()}) of this budget.`;

  try {
    new Notification(title, {
      body,
      tag: `budget-alert-${alert.budgetId}`,
    });
  } catch {
    // Ignore environments where Notification constructor is restricted (e.g., certain mobile PWAs)
  }
}

export async function createBudget(
  userId: string,
  input: CreateBudgetInput,
): Promise<Budget> {
  const name = input.name.trim();
  if (!name) {
    throw new Error('Budget name is required.');
  }

  const startDate = input.start_date.trim();
  const endDate = input.end_date.trim();
  if (!startDate || !endDate) {
    throw new Error('Start date and end date are required.');
  }
  if (endDate < startDate) {
    throw new Error('End date must be on or after the start date.');
  }

  const limitAmount = roundMoney(Number(input.limit_amount));
  if (!Number.isFinite(limitAmount) || limitAmount <= 0) {
    throw new Error('Budget limit must be a positive number.');
  }

  const rawThreshold =
    input.alert_threshold_pct !== undefined ? Number(input.alert_threshold_pct) : 80;
  if (!Number.isFinite(rawThreshold) || rawThreshold < 1 || rawThreshold > 100) {
    throw new Error('Alert threshold must be between 1% and 100%.');
  }
  const alertThresholdPct = Math.round(rawThreshold);

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  let createdBudget!: Budget;

  await db.transaction('rw', db.budgets, db.sync_queue, async () => {
    createdBudget = {
      id,
      user_id: userId,
      category_id: input.category_id ?? null,
      activity_id: input.activity_id ?? null,
      name,
      period_type: input.period_type,
      start_date: startDate,
      end_date: endDate,
      limit_amount: limitAmount,
      alert_threshold_pct: alertThresholdPct,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await db.budgets.put(createdBudget);
    await enqueueSync('budgets', createdBudget.id, { ...createdBudget });
  });

  triggerBackgroundSync(userId);
  return createdBudget;
}

export async function softDeleteBudget(id: string): Promise<Budget | null> {
  const now = new Date().toISOString();
  let deletedBudget: Budget | null = null;

  await db.transaction('rw', db.budgets, db.sync_queue, async () => {
    const existing = await db.budgets.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    deletedBudget = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    await db.budgets.put(deletedBudget);
    await enqueueSync('budgets', deletedBudget.id, { ...deletedBudget });
  });

  if (deletedBudget) {
    triggerBackgroundSync((deletedBudget as Budget).user_id);
  }
  return deletedBudget;
}

export async function recordExpense(
  userId: string,
  input: RecordExpenseInput,
): Promise<{ expense: Expense; budgetAlert: BudgetAlertStatus | null }> {
  const title = input.title.trim();
  if (!title) {
    throw new Error('Expense title is required.');
  }

  const amount = roundMoney(Number(input.amount));
  if (!Number.isFinite(amount) || amount <= 0) {
    throw new Error('Expense amount must be a positive number.');
  }

  const expenseDate = input.expense_date.trim();
  if (!expenseDate) {
    throw new Error('Expense date is required.');
  }

  const activityId = input.activity_id ?? null;
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  let createdExpense!: Expense;
  let budgetAlert: BudgetAlertStatus | null = null;

  await db.transaction(
    'rw',
    db.activities,
    db.budgets,
    db.expenses,
    db.sync_queue,
    async () => {
      const [userActivities, userBudgets, existingExpenses] = await Promise.all([
        db.activities
          .where('user_id')
          .equals(userId)
          .filter((a) => a.deleted_at === null)
          .toArray(),
        db.budgets
          .where('user_id')
          .equals(userId)
          .filter((b) => b.deleted_at === null)
          .toArray(),
        db.expenses
          .where('user_id')
          .equals(userId)
          .filter((e) => e.deleted_at === null)
          .toArray(),
      ]);

      const activityCategoryMap = new Map(userActivities.map((a) => [a.id, a.category_id]));

      const targetBudget: Budget | null = input.budget_id
        ? (userBudgets.find((b) => b.id === input.budget_id) ?? null)
        : findMatchingActiveBudget(userBudgets, expenseDate, activityId, activityCategoryMap);

      createdExpense = {
        id,
        user_id: userId,
        activity_id: activityId,
        budget_id: targetBudget?.id ?? input.budget_id ?? null,
        expense_date: expenseDate,
        title,
        amount,
        notes: input.notes?.trim() || null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };

      await db.expenses.put(createdExpense);
      await enqueueSync('expenses', createdExpense.id, { ...createdExpense });

      if (
        targetBudget &&
        targetBudget.start_date <= expenseDate &&
        expenseDate <= targetBudget.end_date
      ) {
        budgetAlert = evaluateBudgetStatus(
          targetBudget,
          [...existingExpenses, createdExpense],
          activityCategoryMap,
        );
      }
    },
  );

  if (budgetAlert) {
    sendBudgetWebNotification(budgetAlert);
  }

  triggerBackgroundSync(userId);
  return { expense: createdExpense, budgetAlert };
}

export async function softDeleteExpense(id: string): Promise<Expense | null> {
  const now = new Date().toISOString();
  let deletedExpense: Expense | null = null;

  await db.transaction('rw', db.expenses, db.sync_queue, async () => {
    const existing = await db.expenses.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    deletedExpense = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    await db.expenses.put(deletedExpense);
    await enqueueSync('expenses', deletedExpense.id, { ...deletedExpense });
  });

  if (deletedExpense) {
    triggerBackgroundSync((deletedExpense as Expense).user_id);
  }
  return deletedExpense;
}

export async function recordLoss(userId: string, input: RecordLossInput): Promise<Loss> {
  const reason = input.reason.trim();
  if (!reason) {
    throw new Error('Loss reason is required.');
  }

  const lossDate = input.loss_date.trim();
  if (!lossDate) {
    throw new Error('Loss date is required.');
  }

  let quantity: number | null = null;
  if (input.quantity !== undefined && input.quantity !== null) {
    const parsedQty = Number(input.quantity);
    if (!Number.isFinite(parsedQty) || parsedQty <= 0) {
      throw new Error('Quantity must be a positive number.');
    }
    quantity = roundMoney(parsedQty);
  }

  const estimatedValue = roundMoney(Number(input.estimated_value ?? 0));
  if (!Number.isFinite(estimatedValue) || estimatedValue < 0) {
    throw new Error('Estimated value must be a valid non-negative number.');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  let createdLoss!: Loss;

  await db.transaction('rw', db.losses, db.sync_queue, async () => {
    createdLoss = {
      id,
      user_id: userId,
      activity_id: input.activity_id ?? null,
      loss_date: lossDate,
      reason,
      quantity,
      estimated_value: estimatedValue,
      notes: input.notes?.trim() || null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await db.losses.put(createdLoss);
    await enqueueSync('losses', createdLoss.id, { ...createdLoss });
  });

  triggerBackgroundSync(userId);
  return createdLoss;
}

export async function softDeleteLoss(id: string): Promise<Loss | null> {
  const now = new Date().toISOString();
  let deletedLoss: Loss | null = null;

  await db.transaction('rw', db.losses, db.sync_queue, async () => {
    const existing = await db.losses.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    deletedLoss = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    await db.losses.put(deletedLoss);
    await enqueueSync('losses', deletedLoss.id, { ...deletedLoss });
  });

  if (deletedLoss) {
    triggerBackgroundSync((deletedLoss as Loss).user_id);
  }
  return deletedLoss;
}

/**
 * Resizes and compresses an image client-side using a canvas (max 1024px, JPEG).
 */
export async function compressReminderPhoto(file: File | Blob): Promise<Blob> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not read the selected image.'));
      image.src = objectUrl;
    });

    const sourceWidth = img.naturalWidth || img.width;
    const sourceHeight = img.naturalHeight || img.height;
    if (!sourceWidth || !sourceHeight) {
      return file;
    }

    const scale = Math.min(1, MAX_PHOTO_DIMENSION / Math.max(sourceWidth, sourceHeight));
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return file;
    }

    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
    ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

    const compressed = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob((blob) => resolve(blob), 'image/jpeg', PHOTO_JPEG_QUALITY);
    });

    return compressed ?? file;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function uploadReminderPhotoNow(
  reminderId: string,
  storagePath: string,
  blob: Blob,
): Promise<boolean> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return false;
  }

  try {
    const { error } = await supabase.storage
      .from(REMINDER_PHOTO_BUCKET)
      .upload(storagePath, blob, {
        contentType: 'image/jpeg',
        upsert: true,
      });

    if (error) {
      return false;
    }

    await db.reminder_photos.update(reminderId, {
      uploaded: true,
      updated_at: new Date().toISOString(),
    });
    return true;
  } catch {
    return false;
  }
}

export interface ResolvedPhoto {
  url: string;
  isObjectUrl: boolean;
  source: 'local' | 'remote';
}

export async function resolveReminderPhotoUrl(
  reminder: Pick<Reminder, 'id' | 'photo_url'>,
): Promise<ResolvedPhoto | null> {
  const localById = await db.reminder_photos.get(reminder.id);
  if (localById?.blob) {
    return {
      url: URL.createObjectURL(localById.blob),
      isObjectUrl: true,
      source: 'local',
    };
  }

  if (reminder.photo_url) {
    const localByPath = await db.reminder_photos
      .where('storage_path')
      .equals(reminder.photo_url)
      .first();
    if (localByPath?.blob) {
      return {
        url: URL.createObjectURL(localByPath.blob),
        isObjectUrl: true,
        source: 'local',
      };
    }

    if (typeof navigator === 'undefined' || navigator.onLine) {
      try {
        const { data, error } = await supabase.storage
          .from(REMINDER_PHOTO_BUCKET)
          .createSignedUrl(reminder.photo_url, 3600);
        if (!error && data?.signedUrl) {
          return {
            url: data.signedUrl,
            isObjectUrl: false,
            source: 'remote',
          };
        }
      } catch {
        return null;
      }
    }
  }

  return null;
}

export async function createReminder(
  userId: string,
  input: CreateReminderInput,
): Promise<Reminder> {
  const title = input.title.trim();
  if (!title) {
    throw new Error('Reminder title is required.');
  }

  const dueAtParsed = new Date(input.due_at);
  if (!input.due_at || Number.isNaN(dueAtParsed.getTime())) {
    throw new Error('A valid due date and time is required.');
  }
  const dueAtIso = dueAtParsed.toISOString();

  let recurrenceDays: number | null = null;
  if (input.recurrence_days !== undefined && input.recurrence_days !== null) {
    const parsedDays = Math.round(Number(input.recurrence_days));
    if (!Number.isFinite(parsedDays) || parsedDays <= 0) {
      throw new Error('Recurrence interval must be a positive number of days.');
    }
    recurrenceDays = parsedDays;
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();

  let compressedBlob: Blob | null = null;
  let storagePath: string | null = null;
  if (input.photoFile) {
    compressedBlob = await compressReminderPhoto(input.photoFile);
    storagePath = `${userId}/${id}.jpg`;
  }

  let createdReminder!: Reminder;

  await db.transaction('rw', db.reminders, db.reminder_photos, db.sync_queue, async () => {
    createdReminder = {
      id,
      user_id: userId,
      activity_id: input.activity_id ?? null,
      title,
      reminder_type: input.reminder_type,
      due_at: dueAtIso,
      recurrence_days: recurrenceDays,
      instructions: input.instructions?.trim() || null,
      photo_url: storagePath,
      is_completed: false,
      completed_at: null,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await db.reminders.put(createdReminder);
    await enqueueSync('reminders', createdReminder.id, { ...createdReminder });

    if (compressedBlob && storagePath) {
      await db.reminder_photos.put({
        reminder_id: id,
        user_id: userId,
        storage_path: storagePath,
        blob: compressedBlob,
        mime_type: 'image/jpeg',
        uploaded: false,
        updated_at: now,
      });
    }
  });

  if (compressedBlob && storagePath) {
    void uploadReminderPhotoNow(id, storagePath, compressedBlob);
  }

  void scheduleReminderNotification(createdReminder);
  triggerBackgroundSync(userId);
  return createdReminder;
}

export async function attachReminderPhoto(
  userId: string,
  reminderId: string,
  file: File | Blob,
): Promise<Reminder> {
  const compressedBlob = await compressReminderPhoto(file);
  const storagePath = `${userId}/${reminderId}.jpg`;
  const now = new Date().toISOString();
  let updated!: Reminder;

  await db.transaction('rw', db.reminders, db.reminder_photos, db.sync_queue, async () => {
    const existing = await db.reminders.get(reminderId);
    if (!existing || existing.deleted_at !== null) {
      throw new Error('Reminder was not found.');
    }
    updated = { ...existing, photo_url: storagePath, updated_at: now };
    await db.reminders.put(updated);
    await enqueueSync('reminders', updated.id, { ...updated });
    await db.reminder_photos.put({
      reminder_id: reminderId,
      user_id: userId,
      storage_path: storagePath,
      blob: compressedBlob,
      mime_type: 'image/jpeg',
      uploaded: false,
      updated_at: now,
    });
  });

  void uploadReminderPhotoNow(reminderId, storagePath, compressedBlob);
  triggerBackgroundSync(userId);
  return updated;
}

export async function completeReminder(
  userId: string,
  id: string,
): Promise<{ completed: Reminder; nextReminder: Reminder | null }> {
  const now = new Date().toISOString();
  let completed!: Reminder;
  let nextReminder: Reminder | null = null;

  await db.transaction('rw', db.reminders, db.sync_queue, async () => {
    const existing = await db.reminders.get(id);
    if (!existing || existing.deleted_at !== null) {
      throw new Error('Reminder was not found.');
    }

    completed = {
      ...existing,
      is_completed: true,
      completed_at: now,
      updated_at: now,
    };

    await db.reminders.put(completed);
    await enqueueSync('reminders', completed.id, { ...completed });

    if (existing.recurrence_days && existing.recurrence_days > 0) {
      const baseTime = new Date(existing.due_at);
      const validBase = Number.isNaN(baseTime.getTime()) ? new Date() : baseTime;
      const nextDueDate = new Date(
        validBase.getTime() + existing.recurrence_days * 24 * 60 * 60 * 1000,
      );

      nextReminder = {
        id: crypto.randomUUID(),
        user_id: userId,
        activity_id: existing.activity_id,
        title: existing.title,
        reminder_type: existing.reminder_type,
        due_at: nextDueDate.toISOString(),
        recurrence_days: existing.recurrence_days,
        instructions: existing.instructions,
        photo_url: existing.photo_url,
        is_completed: false,
        completed_at: null,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };

      await db.reminders.put(nextReminder);
      await enqueueSync('reminders', nextReminder.id, { ...nextReminder });
    }
  });

  void cancelReminderNotification(id);
  if (nextReminder) {
    void scheduleReminderNotification(nextReminder);
  }
  triggerBackgroundSync(userId);
  return { completed, nextReminder };
}

export async function softDeleteReminder(id: string): Promise<Reminder | null> {
  const now = new Date().toISOString();
  let deletedReminder: Reminder | null = null;

  await db.transaction('rw', db.reminders, db.sync_queue, async () => {
    const existing = await db.reminders.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    deletedReminder = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    await db.reminders.put(deletedReminder);
    await enqueueSync('reminders', deletedReminder.id, { ...deletedReminder });
  });

  void cancelReminderNotification(id);
  if (deletedReminder) {
    triggerBackgroundSync((deletedReminder as Reminder).user_id);
  }
  return deletedReminder;
}

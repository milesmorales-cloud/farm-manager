import Dexie, { type EntityTable } from 'dexie';

export const SYNC_TABLE_ORDER = [
  'profiles',
  'categories',
  'activities',
  'products',
  'customers',
  'budgets',
  'sales',
  'debt_payments',
  'expenses',
  'losses',
  'reminders',
] as const;

export type SyncTableName = (typeof SYNC_TABLE_ORDER)[number];

export interface SyncableRecord {
  id: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface Profile extends SyncableRecord {
  email: string | null;
  full_name: string | null;
  farm_name: string;
  currency: string;
}

export interface Category extends SyncableRecord {
  user_id: string;
  name: string;
  slug: string;
  type: 'livestock' | 'farming' | 'custom';
  icon?: string | null;
  description: string | null;
  is_default: boolean;
}

export interface Activity extends SyncableRecord {
  user_id: string;
  category_id: string;
  name: string;
  status: 'active' | 'archived';
  notes: string | null;
  started_at: string | null;
}

export interface Product extends SyncableRecord {
  user_id: string;
  category_id: string;
  activity_id: string | null;
  name: string;
  unit: string;
  default_unit_price: number;
  stock_quantity: number;
}

export interface Customer extends SyncableRecord {
  user_id: string;
  name: string;
  phone: string | null;
  notes: string | null;
}

export type BudgetPeriodType = 'monthly' | 'seasonal' | 'custom';

export interface Budget extends SyncableRecord {
  user_id: string;
  category_id: string | null;
  activity_id: string | null;
  name: string;
  period_type: BudgetPeriodType;
  start_date: string;
  end_date: string;
  limit_amount: number;
  alert_threshold_pct: number;
}

export interface Sale extends SyncableRecord {
  user_id: string;
  category_id: string;
  activity_id: string | null;
  product_id: string | null;
  customer_id: string | null;
  quantity: number;
  unit_price: number;
  total_amount: number;
  amount_paid: number;
  payment_status: 'paid' | 'partial' | 'unpaid';
  sale_date: string;
  notes: string | null;
}

export interface DebtPayment extends SyncableRecord {
  user_id: string;
  sale_id: string;
  customer_id: string;
  amount: number;
  payment_date: string;
  payment_method: string | null;
  notes: string | null;
  approved_by_owner?: boolean | null;
}

export interface Expense extends SyncableRecord {
  user_id: string;
  activity_id: string | null;
  budget_id: string | null;
  expense_date: string;
  title: string;
  amount: number;
  notes: string | null;
}

export interface Loss extends SyncableRecord {
  user_id: string;
  activity_id: string | null;
  loss_date: string;
  reason: string;
  quantity: number | null;
  estimated_value: number;
  notes: string | null;
}

export type ReminderType = 'vaccine' | 'fertilizer' | 'medicine' | 'harvest' | 'other';

export interface Reminder extends SyncableRecord {
  user_id: string;
  activity_id: string | null;
  title: string;
  reminder_type: ReminderType;
  due_at: string;
  recurrence_days: number | null;
  instructions: string | null;
  photo_url: string | null;
  is_completed: boolean;
  completed_at: string | null;
}

export interface ReminderPhotoCache {
  reminder_id: string;
  user_id: string;
  storage_path: string;
  blob: Blob;
  mime_type: string;
  uploaded: boolean;
  updated_at: string;
}

export interface SyncQueueItem {
  id?: number;
  table_name: SyncTableName;
  record_id: string;
  operation: 'upsert' | 'delete';
  payload: Record<string, unknown>;
  created_at: string;
  synced_at: string | null;
  last_error: string | null;
  attempts: number;
}

export interface SyncMetaEntry {
  key: string;
  value: string;
  updated_at: string;
}

export interface SeedUser {
  id: string;
  email: string | null;
  full_name: string | null;
}

class FarmManagerDB extends Dexie {
  profiles!: EntityTable<Profile, 'id'>;
  categories!: EntityTable<Category, 'id'>;
  activities!: EntityTable<Activity, 'id'>;
  products!: EntityTable<Product, 'id'>;
  customers!: EntityTable<Customer, 'id'>;
  budgets!: EntityTable<Budget, 'id'>;
  sales!: EntityTable<Sale, 'id'>;
  debt_payments!: EntityTable<DebtPayment, 'id'>;
  expenses!: EntityTable<Expense, 'id'>;
  losses!: EntityTable<Loss, 'id'>;
  reminders!: EntityTable<Reminder, 'id'>;
  reminder_photos!: EntityTable<ReminderPhotoCache, 'reminder_id'>;
  sync_queue!: EntityTable<SyncQueueItem, 'id'>;
  sync_meta!: EntityTable<SyncMetaEntry, 'key'>;

  constructor() {
    super('farm_manager_db');

    this.version(1).stores({
      profiles: 'id, updated_at',
      categories: 'id, user_id, slug, updated_at, [user_id+slug]',
      activities: 'id, user_id, category_id, status, updated_at',
      products: 'id, user_id, category_id, activity_id, updated_at',
      customers: 'id, user_id, name, updated_at',
      budgets: 'id, user_id, category_id, activity_id, updated_at',
      sales: 'id, user_id, category_id, activity_id, product_id, customer_id, sale_date, payment_status, updated_at',
      debt_payments: 'id, user_id, sale_id, customer_id, payment_date, updated_at',
      expenses: 'id, user_id, category_id, activity_id, budget_id, expense_date, updated_at',
      losses: 'id, user_id, category_id, activity_id, product_id, loss_date, updated_at',
      reminders: 'id, user_id, category_id, activity_id, due_at, is_completed, updated_at',
      sync_queue: '++id, table_name, record_id, created_at, synced_at',
      sync_meta: 'key, updated_at',
    });

    this.version(2)
      .stores({
        profiles: 'id, updated_at',
        categories: 'id, user_id, slug, updated_at, [user_id+slug]',
        activities: 'id, user_id, category_id, status, updated_at',
        products: 'id, user_id, category_id, activity_id, updated_at',
        customers: 'id, user_id, name, updated_at',
        budgets:
          'id, user_id, category_id, activity_id, period_type, start_date, end_date, updated_at',
        sales:
          'id, user_id, category_id, activity_id, product_id, customer_id, sale_date, payment_status, updated_at',
        debt_payments: 'id, user_id, sale_id, customer_id, payment_date, updated_at',
        expenses: 'id, user_id, activity_id, budget_id, expense_date, updated_at',
        losses: 'id, user_id, activity_id, loss_date, updated_at',
        reminders: 'id, user_id, activity_id, reminder_type, due_at, is_completed, updated_at',
        reminder_photos: 'reminder_id, user_id, storage_path, uploaded, updated_at',
        sync_queue: '++id, table_name, record_id, created_at, synced_at',
        sync_meta: 'key, updated_at',
      })
      .upgrade(async (tx) => {
        await tx
          .table('sales')
          .toCollection()
          .modify((sale: Record<string, unknown>) => {
            if (sale.payment_status === 'credit') {
              sale.payment_status = 'unpaid';
            }
          });

        await tx
          .table('customers')
          .toCollection()
          .modify((customer: Record<string, unknown>) => {
            delete customer.balance_due;
            delete customer.location;
          });

        await tx
          .table('sync_queue')
          .toCollection()
          .modify((item: SyncQueueItem) => {
            if (item.table_name === 'sales' && item.payload?.payment_status === 'credit') {
              item.payload = { ...item.payload, payment_status: 'unpaid' };
            }
            if (item.table_name === 'customers' && item.payload) {
              const p = item.payload;
              item.payload = {
                id: p.id,
                user_id: p.user_id,
                name: p.name,
                phone: p.phone ?? null,
                notes: p.notes ?? null,
                created_at: p.created_at,
                updated_at: p.updated_at,
                deleted_at: p.deleted_at ?? null,
              };
            }
          });
      });
  }
}

export const db = new FarmManagerDB();

export async function enqueueSync(
  tableName: SyncTableName,
  recordId: string,
  payload: Record<string, unknown>,
  operation: 'upsert' | 'delete' = 'upsert',
): Promise<number | undefined> {
  return db.sync_queue.add({
    table_name: tableName,
    record_id: recordId,
    operation,
    payload,
    created_at: new Date().toISOString(),
    synced_at: null,
    last_error: null,
    attempts: 0,
  });
}

const DEFAULT_CATEGORIES: ReadonlyArray<{
  name: string;
  slug: string;
  type: 'livestock' | 'farming';
  icon: string;
  description: string;
}> = [
  {
    name: 'Livestock',
    slug: 'livestock',
    type: 'livestock',
    icon: 'livestock',
    description: 'Cattle, poultry, goats, dairy, feed, and herd records',
  },
  {
    name: 'Farming',
    slug: 'farming',
    type: 'farming',
    icon: 'farming',
    description: 'Crops, planting cycles, harvests, inputs, and field sales',
  },
];

function buildDefaultFarmName(fullName: string | null): string {
  const trimmed = fullName?.trim();
  if (!trimmed) {
    return 'My Farm';
  }
  const firstName = trimmed.split(/\s+/)[0];
  return `${firstName}'s Farm`;
}

function normalizeCategoryName(name: string): string {
  return name.trim().toLowerCase();
}

/**
 * Deduplicates local active categories for a user by case-insensitive name.
 * Prefers server-synced records (not sitting unsynced in sync_queue) and earlier created_at,
 * preventing duplicate starter categories when Supabase's handle_new_user trigger already seeded them.
 */
export async function deduplicateCategoriesByName(userId: string): Promise<number> {
  let removedCount = 0;

  await db.transaction('rw', db.categories, db.sync_queue, async () => {
    const activeCategories = await db.categories
      .where('user_id')
      .equals(userId)
      .filter((category) => category.deleted_at === null)
      .toArray();

    if (activeCategories.length <= 1) {
      return;
    }

    const unsyncedCategoryQueue = await db.sync_queue
      .filter((row) => row.table_name === 'categories' && row.synced_at === null)
      .toArray();
    const unsyncedIds = new Set(unsyncedCategoryQueue.map((row) => row.record_id));

    const groups = new Map<string, Category[]>();
    for (const category of activeCategories) {
      const key = normalizeCategoryName(category.name);
      const bucket = groups.get(key) ?? [];
      bucket.push(category);
      groups.set(key, bucket);
    }

    for (const group of groups.values()) {
      if (group.length <= 1) {
        continue;
      }

      // Keep synced/remote record first, then earliest created_at
      group.sort((a, b) => {
        const aUnsynced = unsyncedIds.has(a.id) ? 1 : 0;
        const bUnsynced = unsyncedIds.has(b.id) ? 1 : 0;
        if (aUnsynced !== bUnsynced) {
          return aUnsynced - bUnsynced;
        }
        return (a.created_at || '').localeCompare(b.created_at || '');
      });

      const duplicates = group.slice(1);
      for (const duplicate of duplicates) {
        await db.categories.delete(duplicate.id);
        removedCount += 1;

        const queueItems = unsyncedCategoryQueue.filter(
          (item) => item.record_id === duplicate.id && item.id !== undefined,
        );
        for (const queueItem of queueItems) {
          if (queueItem.id !== undefined) {
            await db.sync_queue.delete(queueItem.id);
          }
        }
      }
    }
  });

  return removedCount;
}

/**
 * Seeds local default profile and starter categories (Livestock, Farming) only when missing.
 * Starter categories are inserted ONLY when db.categories for this user is still empty
 * (e.g., offline-only launch or after initial Supabase pull returned no categories),
 * and deduplicated by case-insensitive name so Supabase handle_new_user seeds are never duplicated.
 */
export async function seedDefaultData(user: SeedUser): Promise<void> {
  const now = new Date().toISOString();

  await db.transaction('rw', db.profiles, db.categories, db.sync_queue, async () => {
    const existingProfile = await db.profiles.get(user.id);
    if (!existingProfile) {
      const profile: Profile = {
        id: user.id,
        email: user.email,
        full_name: user.full_name,
        farm_name: buildDefaultFarmName(user.full_name),
        currency: 'TZS',
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      await db.profiles.put(profile);
      await enqueueSync('profiles', profile.id, { ...profile });
    }

    const existingCategories = await db.categories
      .where('user_id')
      .equals(user.id)
      .filter((category) => category.deleted_at === null)
      .toArray();

    // Only seed starter categories if the user has no categories at all
    if (existingCategories.length > 0) {
      return;
    }

    const existingNames = new Set(
      existingCategories.map((category) => normalizeCategoryName(category.name)),
    );

    for (const template of DEFAULT_CATEGORIES) {
      if (existingNames.has(normalizeCategoryName(template.name))) {
        continue;
      }

      const category: Category = {
        id: crypto.randomUUID(),
        user_id: user.id,
        name: template.name,
        slug: template.slug,
        type: template.type,
        icon: template.icon,
        description: template.description,
        is_default: true,
        created_at: now,
        updated_at: now,
        deleted_at: null,
      };
      await db.categories.put(category);
      await enqueueSync('categories', category.id, { ...category });
      existingNames.add(normalizeCategoryName(category.name));
    }
  });
}

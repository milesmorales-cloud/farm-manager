import {
  db,
  enqueueSync,
  type Activity,
  type Category,
  type Product,
  type Profile,
} from './db';
import { syncAll } from './sync';

export const DEFAULT_CURRENCY = 'TZS';
export const APP_BACKGROUND_IMAGE = '/bg-default.jpg';

export interface UpdateProfileInput {
  full_name: string | null;
  farm_name: string;
  currency: string;
}

export interface CreateCategoryInput {
  name: string;
  icon?: string | null;
}

export interface CreateActivityInput {
  category_id: string;
  name: string;
}

export interface CreateProductInput {
  activity_id: string;
  name: string;
  unit: string;
  default_unit_price: number;
}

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

function slugify(value: string): string {
  const base = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return base || 'category';
}

function normalizeCurrency(currency: string): string {
  const cleaned = currency.trim().toUpperCase().replace(/[^A-Z]/g, '');
  return cleaned.slice(0, 6) || DEFAULT_CURRENCY;
}

export function formatCurrencyAmount(amount: number, currency: string = DEFAULT_CURRENCY): string {
  const code = normalizeCurrency(currency);
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const hasFraction = Math.abs(safeAmount % 1) > 0.0001;
  const formatted = new Intl.NumberFormat(undefined, {
    minimumFractionDigits: hasFraction ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(safeAmount);
  return `${code} ${formatted}`;
}

export async function updateProfile(
  userId: string,
  input: UpdateProfileInput,
): Promise<Profile> {
  const farmName = input.farm_name.trim();
  if (!farmName) {
    throw new Error('Farm name is required.');
  }

  const fullName = input.full_name?.trim() || null;
  const currency = normalizeCurrency(input.currency);
  const now = new Date().toISOString();

  let updatedProfile!: Profile;

  await db.transaction('rw', db.profiles, db.sync_queue, async () => {
    const existing = await db.profiles.get(userId);
    updatedProfile = {
      id: userId,
      email: existing?.email ?? null,
      full_name: fullName,
      farm_name: farmName,
      currency,
      created_at: existing?.created_at ?? now,
      updated_at: now,
      deleted_at: null,
    };

    await db.profiles.put(updatedProfile);
    await enqueueSync('profiles', updatedProfile.id, { ...updatedProfile });
  });

  triggerBackgroundSync(userId);
  return updatedProfile;
}

export async function createCategory(
  userId: string,
  input: CreateCategoryInput,
): Promise<Category> {
  const name = input.name.trim();
  if (!name) {
    throw new Error('Category name is required.');
  }

  const icon = input.icon?.trim() || null;
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const normalizedName = name.toLowerCase();

  let createdCategory!: Category;

  await db.transaction('rw', db.categories, db.sync_queue, async () => {
    const allUserCategories = await db.categories
      .where('user_id')
      .equals(userId)
      .toArray();

    const activeDuplicate = allUserCategories.find(
      (cat) => cat.deleted_at === null && cat.name.trim().toLowerCase() === normalizedName,
    );
    if (activeDuplicate) {
      throw new Error(`A category named "${activeDuplicate.name}" already exists.`);
    }

    const baseSlug = slugify(name);
    const slugTaken = allUserCategories.some((cat) => cat.slug === baseSlug);
    const slug = slugTaken ? `${baseSlug}-${id.slice(0, 6)}` : baseSlug;

    createdCategory = {
      id,
      user_id: userId,
      name,
      slug,
      type: 'custom',
      icon,
      description: null,
      is_default: false,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await db.categories.put(createdCategory);
    await enqueueSync('categories', createdCategory.id, { ...createdCategory });
  });

  triggerBackgroundSync(userId);
  return createdCategory;
}

export async function softDeleteCategory(id: string): Promise<Category | null> {
  const now = new Date().toISOString();
  let deletedCategory: Category | null = null;

  await db.transaction('rw', db.categories, db.activities, db.products, db.sync_queue, async () => {
    const existing = await db.categories.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    const activeActivities = await db.activities
      .where('category_id')
      .equals(id)
      .filter((activity) => activity.deleted_at === null)
      .count();

    if (activeActivities > 0) {
      throw new Error(
        'Cannot remove a category that still has activities. Delete its activities first.',
      );
    }

    const activeProducts = await db.products
      .where('category_id')
      .equals(id)
      .filter((product) => product.deleted_at === null)
      .count();

    if (activeProducts > 0) {
      throw new Error(
        'Cannot remove a category that still has products. Delete its products first.',
      );
    }

    deletedCategory = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    await db.categories.put(deletedCategory);
    await enqueueSync('categories', deletedCategory.id, { ...deletedCategory });
  });

  if (deletedCategory) {
    triggerBackgroundSync((deletedCategory as Category).user_id);
  }
  return deletedCategory;
}

export async function createActivity(
  userId: string,
  input: CreateActivityInput,
): Promise<Activity> {
  const name = input.name.trim();
  if (!name) {
    throw new Error('Activity name is required.');
  }
  if (!input.category_id) {
    throw new Error('Category is required.');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  let createdActivity!: Activity;

  await db.transaction('rw', db.categories, db.activities, db.sync_queue, async () => {
    const category = await db.categories.get(input.category_id);
    if (!category || category.deleted_at !== null) {
      throw new Error('Selected category was not found.');
    }

    createdActivity = {
      id,
      user_id: userId,
      category_id: input.category_id,
      name,
      status: 'active',
      notes: null,
      started_at: now,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await db.activities.put(createdActivity);
    await enqueueSync('activities', createdActivity.id, { ...createdActivity });
  });

  triggerBackgroundSync(userId);
  return createdActivity;
}

export async function toggleActivityStatus(id: string): Promise<Activity | null> {
  const now = new Date().toISOString();
  let updatedActivity: Activity | null = null;

  await db.transaction('rw', db.activities, db.sync_queue, async () => {
    const existing = await db.activities.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    const nextStatus: Activity['status'] =
      existing.status === 'active' ? 'archived' : 'active';

    updatedActivity = {
      ...existing,
      status: nextStatus,
      updated_at: now,
    };

    await db.activities.put(updatedActivity);
    await enqueueSync('activities', updatedActivity.id, { ...updatedActivity });
  });

  if (updatedActivity) {
    triggerBackgroundSync((updatedActivity as Activity).user_id);
  }
  return updatedActivity;
}

export async function softDeleteActivity(id: string): Promise<Activity | null> {
  const now = new Date().toISOString();
  let deletedActivity: Activity | null = null;

  await db.transaction('rw', db.activities, db.products, db.sync_queue, async () => {
    const existing = await db.activities.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    deletedActivity = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    await db.activities.put(deletedActivity);
    await enqueueSync('activities', deletedActivity.id, { ...deletedActivity });

    // Soft-delete active products attached to this activity; existing historical sales remain untouched
    const childProducts = await db.products
      .where('activity_id')
      .equals(id)
      .filter((product) => product.deleted_at === null)
      .toArray();

    for (const product of childProducts) {
      const deletedProduct: Product = {
        ...product,
        deleted_at: now,
        updated_at: now,
      };
      await db.products.put(deletedProduct);
      await enqueueSync('products', deletedProduct.id, { ...deletedProduct });
    }
  });

  if (deletedActivity) {
    triggerBackgroundSync((deletedActivity as Activity).user_id);
  }
  return deletedActivity;
}

export async function createProduct(
  userId: string,
  input: CreateProductInput,
): Promise<Product> {
  const name = input.name.trim();
  const unit = input.unit.trim();
  const price = Number(input.default_unit_price);

  if (!name) {
    throw new Error('Product name is required.');
  }
  if (!unit) {
    throw new Error('Product unit is required (e.g. liters, trays, kg).');
  }
  if (!Number.isFinite(price) || price < 0) {
    throw new Error('Default unit price must be a valid non-negative number.');
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  let createdProduct!: Product;

  await db.transaction('rw', db.activities, db.products, db.sync_queue, async () => {
    const activity = await db.activities.get(input.activity_id);
    if (!activity || activity.deleted_at !== null) {
      throw new Error('Selected activity was not found.');
    }

    createdProduct = {
      id,
      user_id: userId,
      category_id: activity.category_id,
      activity_id: activity.id,
      name,
      unit,
      default_unit_price: price,
      stock_quantity: 0,
      created_at: now,
      updated_at: now,
      deleted_at: null,
    };

    await db.products.put(createdProduct);
    await enqueueSync('products', createdProduct.id, { ...createdProduct });
  });

  triggerBackgroundSync(userId);
  return createdProduct;
}

/**
 * Updates a product's preset default_unit_price for future sales.
 * Never mutates historical sales records.
 */
export async function updateProductPrice(
  id: string,
  default_unit_price: number,
): Promise<Product | null> {
  const price = Number(default_unit_price);
  if (!Number.isFinite(price) || price < 0) {
    throw new Error('Default unit price must be a valid non-negative number.');
  }

  const now = new Date().toISOString();
  let updatedProduct: Product | null = null;

  await db.transaction('rw', db.products, db.sync_queue, async () => {
    const existing = await db.products.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    updatedProduct = {
      ...existing,
      default_unit_price: price,
      updated_at: now,
    };

    await db.products.put(updatedProduct);
    await enqueueSync('products', updatedProduct.id, { ...updatedProduct });
  });

  if (updatedProduct) {
    triggerBackgroundSync((updatedProduct as Product).user_id);
  }
  return updatedProduct;
}

export async function softDeleteProduct(id: string): Promise<Product | null> {
  const now = new Date().toISOString();
  let deletedProduct: Product | null = null;

  await db.transaction('rw', db.products, db.sync_queue, async () => {
    const existing = await db.products.get(id);
    if (!existing || existing.deleted_at !== null) {
      return;
    }

    deletedProduct = {
      ...existing,
      deleted_at: now,
      updated_at: now,
    };

    await db.products.put(deletedProduct);
    await enqueueSync('products', deletedProduct.id, { ...deletedProduct });
  });

  if (deletedProduct) {
    triggerBackgroundSync((deletedProduct as Product).user_id);
  }
  return deletedProduct;
}

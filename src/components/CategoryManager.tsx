import { useLiveQuery } from 'dexie-react-hooks';
import { Glass } from 'glisse';
import {
  Archive,
  ArrowLeft,
  Check,
  Package,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { useMemo, useState, type FormEvent } from 'react';
import { db, type Category, type Product } from '../lib/db';
import {
  createActivity,
  createProduct,
  formatCurrencyAmount,
  softDeleteActivity,
  softDeleteProduct,
  toggleActivityStatus,
  updateProductPrice,
} from '../lib/farmActions';
import { FarmIcon } from '../lib/icons';

const UNIT_SUGGESTIONS = ['liters', 'trays', 'kg', 'bags', 'crates', 'pieces'] as const;

type ActivityFilter = 'active' | 'archived' | 'all';

export interface CategoryManagerProps {
  userId: string;
  category: Category;
  currency: string;
  onBack: () => void;
}

export function CategoryManager({
  userId,
  category,
  currency,
  onBack,
}: CategoryManagerProps) {
  const [activityName, setActivityName] = useState('');
  const [addingActivity, setAddingActivity] = useState(false);
  const [filter, setFilter] = useState<ActivityFilter>('active');
  const [actionError, setActionError] = useState<string | null>(null);

  const [confirmDeleteActivityId, setConfirmDeleteActivityId] = useState<string | null>(null);
  const [busyActivityId, setBusyActivityId] = useState<string | null>(null);

  // Add Product inline form state (scoped to one activity at a time)
  const [productFormActivityId, setProductFormActivityId] = useState<string | null>(null);
  const [productName, setProductName] = useState('');
  const [productUnit, setProductUnit] = useState('liters');
  const [productPrice, setProductPrice] = useState('');
  const [addingProduct, setAddingProduct] = useState(false);

  // Edit Product price inline state
  const [editingPriceProductId, setEditingPriceProductId] = useState<string | null>(null);
  const [editingPriceValue, setEditingPriceValue] = useState('');
  const [savingPrice, setSavingPrice] = useState(false);
  const [confirmDeleteProductId, setConfirmDeleteProductId] = useState<string | null>(null);
  const [busyProductId, setBusyProductId] = useState<string | null>(null);

  const activities = useLiveQuery(
    async () => {
      const rows = await db.activities
        .where('category_id')
        .equals(category.id)
        .filter((activity) => activity.deleted_at === null && activity.user_id === userId)
        .toArray();
      return rows.sort((a, b) => (b.created_at || '').localeCompare(a.created_at || ''));
    },
    [category.id, userId],
    [],
  );

  const products = useLiveQuery(
    async () => {
      const rows = await db.products
        .where('category_id')
        .equals(category.id)
        .filter((product) => product.deleted_at === null && product.user_id === userId)
        .toArray();
      return rows.sort((a, b) => a.name.localeCompare(b.name));
    },
    [category.id, userId],
    [],
  );

  const productsByActivity = useMemo(() => {
    const grouped = new Map<string, Product[]>();
    for (const product of products) {
      if (!product.activity_id) {
        continue;
      }
      const list = grouped.get(product.activity_id) ?? [];
      list.push(product);
      grouped.set(product.activity_id, list);
    }
    return grouped;
  }, [products]);

  const activeCount = useMemo(
    () => activities.filter((activity) => activity.status === 'active').length,
    [activities],
  );
  const archivedCount = useMemo(
    () => activities.filter((activity) => activity.status !== 'active').length,
    [activities],
  );

  const visibleActivities = useMemo(() => {
    if (filter === 'active') {
      return activities.filter((activity) => activity.status === 'active');
    }
    if (filter === 'archived') {
      return activities.filter((activity) => activity.status !== 'active');
    }
    return activities;
  }, [activities, filter]);

  const handleAddActivity = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setActionError(null);
    setAddingActivity(true);

    try {
      await createActivity(userId, {
        category_id: category.id,
        name: activityName,
      });
      setActivityName('');
      if (filter === 'archived') {
        setFilter('active');
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not add activity.');
    } finally {
      setAddingActivity(false);
    }
  };

  const handleToggleActivityStatus = async (activityId: string) => {
    setActionError(null);
    setBusyActivityId(activityId);
    try {
      await toggleActivityStatus(activityId);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update activity status.');
    } finally {
      setBusyActivityId(null);
    }
  };

  const handleDeleteActivity = async (activityId: string) => {
    setActionError(null);
    setBusyActivityId(activityId);
    try {
      await softDeleteActivity(activityId);
      setConfirmDeleteActivityId(null);
      if (productFormActivityId === activityId) {
        setProductFormActivityId(null);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete activity.');
    } finally {
      setBusyActivityId(null);
    }
  };

  const openProductForm = (activityId: string) => {
    setActionError(null);
    setProductFormActivityId(activityId);
    setProductName('');
    setProductUnit('liters');
    setProductPrice('');
  };

  const handleAddProduct = async (event: FormEvent<HTMLFormElement>, activityId: string) => {
    event.preventDefault();
    setActionError(null);

    const parsedPrice = Number(productPrice);
    if (!productPrice.trim() || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setActionError('Enter a valid preset price (0 or greater).');
      return;
    }

    setAddingProduct(true);
    try {
      await createProduct(userId, {
        activity_id: activityId,
        name: productName,
        unit: productUnit,
        default_unit_price: parsedPrice,
      });
      setProductName('');
      setProductPrice('');
      setProductFormActivityId(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not add product.');
    } finally {
      setAddingProduct(false);
    }
  };

  const startEditingPrice = (product: Product) => {
    setActionError(null);
    setConfirmDeleteProductId(null);
    setEditingPriceProductId(product.id);
    setEditingPriceValue(String(product.default_unit_price));
  };

  const handleSaveProductPrice = async (event: FormEvent<HTMLFormElement>, productId: string) => {
    event.preventDefault();
    setActionError(null);

    const parsedPrice = Number(editingPriceValue);
    if (!editingPriceValue.trim() || !Number.isFinite(parsedPrice) || parsedPrice < 0) {
      setActionError('Enter a valid non-negative price.');
      return;
    }

    setSavingPrice(true);
    try {
      await updateProductPrice(productId, parsedPrice);
      setEditingPriceProductId(null);
      setEditingPriceValue('');
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update product price.');
    } finally {
      setSavingPrice(false);
    }
  };

  const handleDeleteProduct = async (productId: string) => {
    setActionError(null);
    setBusyProductId(productId);
    try {
      await softDeleteProduct(productId);
      setConfirmDeleteProductId(null);
      if (editingPriceProductId === productId) {
        setEditingPriceProductId(null);
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not delete product.');
    } finally {
      setBusyProductId(null);
    }
  };

  return (
    <div className="space-y-5">
      <Glass variant="regular" className="rounded-3xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-2xl border border-white/20 bg-white/[0.1] px-4 py-2 text-sm font-extrabold text-white transition-colors hover:bg-white/[0.18]"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Back to Dashboard</span>
          </button>

          <span className="rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-xs font-bold tracking-wide text-slate-100 uppercase">
            {category.type}
          </span>
        </div>

        <div className="mt-4 flex items-start gap-3.5">
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl border border-emerald-300/35 bg-emerald-500/25 text-emerald-200">
            <FarmIcon
              name={category.icon ?? category.slug ?? category.name}
              className="h-6 w-6"
            />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="text-2xl font-extrabold tracking-tight text-white">{category.name}</h2>
            <p className="mt-1 text-sm text-slate-100/85">
              {category.description ??
                'Organize farm activities and preset product pricing for fast daily sales.'}
            </p>
          </div>
        </div>

        <div className="mt-4 grid grid-cols-3 gap-2.5">
          <div className="rounded-2xl border border-white/15 bg-white/[0.08] p-3">
            <p className="text-[11px] font-bold tracking-wide text-slate-200/80 uppercase">
              Active
            </p>
            <p className="mt-0.5 text-xl font-extrabold text-white">{activeCount}</p>
          </div>
          <div className="rounded-2xl border border-white/15 bg-white/[0.08] p-3">
            <p className="text-[11px] font-bold tracking-wide text-slate-200/80 uppercase">
              Archived
            </p>
            <p className="mt-0.5 text-xl font-extrabold text-white">{archivedCount}</p>
          </div>
          <div className="rounded-2xl border border-white/15 bg-white/[0.08] p-3">
            <p className="text-[11px] font-bold tracking-wide text-slate-200/80 uppercase">
              Products
            </p>
            <p className="mt-0.5 text-xl font-extrabold text-emerald-200">{products.length}</p>
          </div>
        </div>
      </Glass>

      {actionError && (
        <div
          role="alert"
          className="rounded-2xl border border-red-400/55 bg-red-950/75 px-4 py-3 text-sm font-semibold text-red-100"
        >
          {actionError}
        </div>
      )}

      <Glass variant="regular" className="rounded-3xl p-5">
        <form onSubmit={handleAddActivity} className="space-y-3">
          <label
            htmlFor="new-activity-name"
            className="block text-sm font-extrabold tracking-wide text-emerald-200 uppercase"
          >
            Add Activity in {category.name}
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              id="new-activity-name"
              type="text"
              required
              value={activityName}
              onChange={(event) => setActivityName(event.target.value)}
              placeholder="e.g. Dairy Cows, Maize, Layers"
              className="min-h-12 flex-1 rounded-2xl border border-white/20 bg-white/[0.08] px-4 py-2.5 text-base font-semibold text-white placeholder:text-slate-300/60 focus:border-emerald-300 focus:bg-white/[0.12]"
            />
            <button
              type="submit"
              disabled={addingActivity || !activityName.trim()}
              className="inline-flex min-h-12 shrink-0 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-300/60 bg-emerald-500 px-5 py-3 text-sm font-extrabold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-55"
            >
              <Plus className="h-5 w-5 shrink-0" aria-hidden="true" />
              <span>{addingActivity ? 'Adding…' : 'Add Activity'}</span>
            </button>
          </div>
        </form>

        {activities.length > 0 && (
          <div
            role="tablist"
            aria-label="Filter activities"
            className="mt-4 grid grid-cols-3 gap-2"
          >
            {(
              [
                { id: 'active', label: `Active (${activeCount})` },
                { id: 'archived', label: `Archived (${archivedCount})` },
                { id: 'all', label: `All (${activities.length})` },
              ] as const
            ).map((option) => {
              const selected = filter === option.id;
              return (
                <button
                  key={option.id}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => setFilter(option.id)}
                  className={`min-h-11 cursor-pointer rounded-2xl border px-3 py-2 text-xs font-extrabold transition-colors sm:text-sm ${
                    selected
                      ? 'border-emerald-300/60 bg-emerald-500/25 text-white'
                      : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>
        )}
      </Glass>

      {visibleActivities.length === 0 ? (
        <Glass variant="regular" className="rounded-3xl p-6 text-center">
          <p className="text-base font-extrabold text-white">
            {activities.length === 0
              ? `No activities in ${category.name} yet`
              : filter === 'active'
                ? 'No active activities'
                : 'No archived activities'}
          </p>
          <p className="mt-1.5 text-sm text-slate-200/80">
            {activities.length === 0
              ? 'Add your first activity above (such as Dairy Cows, Maize, or Layers), then attach products with preset prices.'
              : filter === 'active' && archivedCount > 0
                ? 'Switch to Archived to view or restore archived activities.'
                : 'Archive an activity whenever a crop season or flock cycle finishes.'}
          </p>
        </Glass>
      ) : (
        <div className="space-y-4">
          {visibleActivities.map((activity) => {
            const activityProducts = productsByActivity.get(activity.id) ?? [];
            const isArchived = activity.status !== 'active';
            const isConfirmingActivityDelete = confirmDeleteActivityId === activity.id;
            const isAddingProductHere = productFormActivityId === activity.id;

            return (
              <Glass key={activity.id} variant="regular" className="rounded-3xl p-5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-extrabold text-white">{activity.name}</h3>
                      <span
                        className={`rounded-full border px-2.5 py-0.5 text-xs font-extrabold uppercase ${
                          isArchived
                            ? 'border-amber-300/45 bg-amber-500/20 text-amber-100'
                            : 'border-emerald-300/45 bg-emerald-500/20 text-emerald-100'
                        }`}
                      >
                        {isArchived ? 'Archived' : 'Active'}
                      </span>
                    </div>
                    <p className="mt-1 text-xs font-semibold text-slate-200/80">
                      {activityProducts.length}{' '}
                      {activityProducts.length === 1 ? 'product' : 'products'} configured
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={busyActivityId === activity.id}
                      onClick={() => void handleToggleActivityStatus(activity.id)}
                      className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.1] px-3.5 py-2 text-xs font-extrabold text-white transition-colors hover:bg-white/[0.18] disabled:opacity-60"
                    >
                      {isArchived ? (
                        <>
                          <RotateCcw className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Restore</span>
                        </>
                      ) : (
                        <>
                          <Archive className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Archive</span>
                        </>
                      )}
                    </button>

                    {isConfirmingActivityDelete ? (
                      <>
                        <button
                          type="button"
                          disabled={busyActivityId === activity.id}
                          onClick={() => void handleDeleteActivity(activity.id)}
                          className="min-h-11 cursor-pointer rounded-xl border border-red-300/60 bg-red-500/85 px-3.5 py-2 text-xs font-extrabold text-white transition-colors hover:bg-red-500 disabled:opacity-60"
                        >
                          {busyActivityId === activity.id ? 'Deleting…' : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteActivityId(null)}
                          className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.1] px-3 py-2 text-xs font-bold text-slate-100 transition-colors hover:bg-white/[0.18]"
                        >
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteActivityId(activity.id)}
                        aria-label={`Delete ${activity.name}`}
                        className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl border border-red-300/40 bg-red-500/20 px-3 py-2 text-red-100 transition-colors hover:bg-red-500/35"
                      >
                        <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-4 border-t border-white/15 pt-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-extrabold tracking-wide text-emerald-200 uppercase">
                      <Package className="h-4 w-4 shrink-0" aria-hidden="true" />
                      <span>Products &amp; Preset Pricing</span>
                    </div>

                    {!isArchived && (
                      <button
                        type="button"
                        onClick={() =>
                          isAddingProductHere
                            ? setProductFormActivityId(null)
                            : openProductForm(activity.id)
                        }
                        className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-300/45 bg-emerald-500/20 px-3.5 py-2 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/30"
                      >
                        {isAddingProductHere ? (
                          <>
                            <X className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>Close Form</span>
                          </>
                        ) : (
                          <>
                            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                            <span>Add Product</span>
                          </>
                        )}
                      </button>
                    )}
                  </div>

                  {isAddingProductHere && (
                    <form
                      onSubmit={(event) => void handleAddProduct(event, activity.id)}
                      className="mt-3 space-y-3 rounded-2xl border border-emerald-300/35 bg-emerald-950/35 p-4"
                    >
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label
                            htmlFor={`product-name-${activity.id}`}
                            className="block text-xs font-bold text-slate-100"
                          >
                            Product Name
                          </label>
                          <input
                            id={`product-name-${activity.id}`}
                            type="text"
                            required
                            value={productName}
                            onChange={(event) => setProductName(event.target.value)}
                            placeholder="e.g. Milk, Eggs, Maize"
                            className="min-h-11 w-full rounded-xl border border-white/20 bg-white/[0.1] px-3.5 py-2 text-sm font-semibold text-white placeholder:text-slate-300/60 focus:border-emerald-300"
                          />
                        </div>

                        <div className="space-y-1">
                          <label
                            htmlFor={`product-price-${activity.id}`}
                            className="block text-xs font-bold text-slate-100"
                          >
                            Preset Unit Price ({currency})
                          </label>
                          <input
                            id={`product-price-${activity.id}`}
                            type="number"
                            inputMode="decimal"
                            min="0"
                            step="any"
                            required
                            value={productPrice}
                            onChange={(event) => setProductPrice(event.target.value)}
                            placeholder="e.g. 2000"
                            className="min-h-11 w-full rounded-xl border border-white/20 bg-white/[0.1] px-3.5 py-2 text-sm font-semibold text-white placeholder:text-slate-300/60 focus:border-emerald-300"
                          />
                        </div>
                      </div>

                      <div className="space-y-2">
                        <label
                          htmlFor={`product-unit-${activity.id}`}
                          className="block text-xs font-bold text-slate-100"
                        >
                          Unit
                        </label>
                        <div className="flex flex-wrap gap-1.5">
                          {UNIT_SUGGESTIONS.map((unitOption) => {
                            const selected = productUnit.trim().toLowerCase() === unitOption;
                            return (
                              <button
                                key={unitOption}
                                type="button"
                                onClick={() => setProductUnit(unitOption)}
                                className={`min-h-11 cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-bold transition-colors ${
                                  selected
                                    ? 'border-emerald-300 bg-emerald-500/30 text-white'
                                    : 'border-white/15 bg-white/[0.08] text-slate-200 hover:bg-white/[0.15]'
                                }`}
                              >
                                {unitOption}
                              </button>
                            );
                          })}
                        </div>
                        <input
                          id={`product-unit-${activity.id}`}
                          type="text"
                          required
                          value={productUnit}
                          onChange={(event) => setProductUnit(event.target.value)}
                          placeholder="e.g. liters, trays, kg, bags"
                          className="min-h-11 w-full rounded-xl border border-white/20 bg-white/[0.1] px-3.5 py-2 text-sm font-semibold text-white placeholder:text-slate-300/60 focus:border-emerald-300"
                        />
                      </div>

                      <div className="flex flex-wrap gap-2 pt-1">
                        <button
                          type="submit"
                          disabled={addingProduct}
                          className="inline-flex min-h-12 flex-1 cursor-pointer items-center justify-center gap-2 rounded-xl border border-emerald-300/60 bg-emerald-500 px-4 py-2.5 text-sm font-extrabold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                        >
                          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>{addingProduct ? 'Saving…' : 'Save Product'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setProductFormActivityId(null)}
                          className="min-h-12 cursor-pointer rounded-xl border border-white/20 bg-white/[0.1] px-4 py-2.5 text-sm font-bold text-white transition-colors hover:bg-white/[0.18]"
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  {activityProducts.length === 0 ? (
                    <div className="mt-3 rounded-2xl border border-dashed border-white/20 bg-white/[0.05] px-4 py-4 text-sm font-medium text-slate-200/80">
                      No products added yet. Set a product name, unit, and default price so Daily
                      Sales can auto-calculate totals instantly.
                    </div>
                  ) : (
                    <ul className="mt-3 space-y-2.5">
                      {activityProducts.map((product) => {
                        const isEditingPrice = editingPriceProductId === product.id;
                        const isConfirmingProductDelete = confirmDeleteProductId === product.id;

                        return (
                          <li
                            key={product.id}
                            className="rounded-2xl border border-white/15 bg-white/[0.08] p-3.5"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="min-w-0 flex-1">
                                <p className="truncate text-base font-extrabold text-white">
                                  {product.name}
                                </p>
                                <p className="mt-0.5 text-sm font-bold text-emerald-200">
                                  {formatCurrencyAmount(product.default_unit_price, currency)}{' '}
                                  <span className="font-semibold text-slate-200/80">
                                    / {product.unit}
                                  </span>
                                </p>
                              </div>

                              <div className="flex items-center gap-2">
                                {!isEditingPrice && (
                                  <button
                                    type="button"
                                    onClick={() => startEditingPrice(product)}
                                    aria-label={`Edit preset price for ${product.name}`}
                                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.1] px-3 py-2 text-xs font-extrabold text-white transition-colors hover:bg-white/[0.18]"
                                  >
                                    <Pencil className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                                    <span>Edit Price</span>
                                  </button>
                                )}

                                {isConfirmingProductDelete ? (
                                  <>
                                    <button
                                      type="button"
                                      disabled={busyProductId === product.id}
                                      onClick={() => void handleDeleteProduct(product.id)}
                                      className="min-h-11 cursor-pointer rounded-xl border border-red-300/60 bg-red-500/85 px-3 py-2 text-xs font-extrabold text-white transition-colors hover:bg-red-500 disabled:opacity-60"
                                    >
                                      {busyProductId === product.id ? 'Removing…' : 'Confirm'}
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setConfirmDeleteProductId(null)}
                                      className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.1] px-3 py-2 text-xs font-bold text-slate-100"
                                    >
                                      Cancel
                                    </button>
                                  </>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setEditingPriceProductId(null);
                                      setConfirmDeleteProductId(product.id);
                                    }}
                                    aria-label={`Delete ${product.name}`}
                                    className="inline-flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-xl border border-red-300/40 bg-red-500/20 text-red-100 transition-colors hover:bg-red-500/35"
                                  >
                                    <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                                  </button>
                                )}
                              </div>
                            </div>

                            {isEditingPrice && (
                              <form
                                onSubmit={(event) => void handleSaveProductPrice(event, product.id)}
                                className="mt-3 space-y-2 border-t border-white/15 pt-3"
                              >
                                <label
                                  htmlFor={`edit-price-${product.id}`}
                                  className="block text-xs font-bold text-slate-100"
                                >
                                  New Preset Unit Price ({currency} / {product.unit})
                                </label>
                                <div className="flex flex-wrap gap-2">
                                  <input
                                    id={`edit-price-${product.id}`}
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    step="any"
                                    required
                                    value={editingPriceValue}
                                    onChange={(event) => setEditingPriceValue(event.target.value)}
                                    className="min-h-11 min-w-32 flex-1 rounded-xl border border-white/20 bg-white/[0.1] px-3.5 py-2 text-sm font-bold text-white focus:border-emerald-300"
                                  />
                                  <button
                                    type="submit"
                                    disabled={savingPrice}
                                    className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-emerald-300/60 bg-emerald-500 px-4 py-2 text-xs font-extrabold text-slate-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
                                  >
                                    <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                                    <span>{savingPrice ? 'Saving…' : 'Save'}</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setEditingPriceProductId(null)}
                                    className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.1] px-3.5 py-2 text-xs font-bold text-white transition-colors hover:bg-white/[0.18]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                                <p className="text-xs font-medium text-slate-200/75">
                                  Updates the preset default price for future sales only; existing
                                  sales stay unchanged.
                                </p>
                              </form>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </Glass>
            );
          })}
        </div>
      )}
    </div>
  );
}

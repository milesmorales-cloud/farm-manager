import { Capacitor } from '@capacitor/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { Glass } from 'glisse';
import { Check, Cloud, Plus, Trash2, User, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useBackOverlay } from '../hooks/useBackstack';
import { applyOtaUpdate, checkForOtaUpdate, useOtaState } from '../lib/otaUpdater';
import { db, type Profile } from '../lib/db';
import {
  createCategory,
  DEFAULT_CURRENCY,
  softDeleteCategory,
  updateProfile,
} from '../lib/farmActions';
import { CATEGORY_ICON_OPTIONS, FarmIcon, type FarmIconName } from '../lib/icons';

const CURRENCY_PRESETS = ['TZS', 'KES', 'UGX', 'RWF', 'USD', 'EUR'] as const;

export interface ProfileModalProps {
  open: boolean;
  onClose: () => void;
  userId: string;
  userEmail: string | null;
  fallbackFullName: string | null;
  fallbackFarmName: string;
  profile: Profile | undefined;
  initialSection?: 'profile' | 'categories';
  syncNote: string;
}

export function ProfileModal(props: ProfileModalProps) {
  if (!props.open) {
    return null;
  }
  return <ProfileModalContent {...props} />;
}

function ProfileModalContent({
  onClose,
  userId,
  userEmail,
  fallbackFullName,
  fallbackFarmName,
  profile,
  initialSection = 'profile',
  syncNote,
}: ProfileModalProps) {
  useBackOverlay(true, onClose);
  const isNative = Capacitor.isNativePlatform();
  const safeTop = isNative ? 'max(env(safe-area-inset-top, 0px), 2.5rem)' : undefined;
  const ota = useOtaState();
  const [otaChecking, setOtaChecking] = useState(false);

  const handleCheckForUpdates = async () => {
    if (otaChecking) return;
    setOtaChecking(true);
    try {
      await checkForOtaUpdate(true);
    } finally {
      setOtaChecking(false);
    }
  };
  const [farmName, setFarmName] = useState(profile?.farm_name || fallbackFarmName);
  const [fullName, setFullName] = useState(profile?.full_name ?? fallbackFullName ?? '');
  const [currency, setCurrency] = useState(profile?.currency || DEFAULT_CURRENCY);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);
  const [profileError, setProfileError] = useState<string | null>(null);

  const [newCategoryName, setNewCategoryName] = useState('');
  const [selectedIcon, setSelectedIcon] = useState<FarmIconName>('egg');
  const [addingCategory, setAddingCategory] = useState(false);
  const [categoryError, setCategoryError] = useState<string | null>(null);
  const [categoryNotice, setCategoryNotice] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const categoriesSectionRef = useRef<HTMLElement | null>(null);

  const categories = useLiveQuery(
    () =>
      db.categories
        .where('user_id')
        .equals(userId)
        .filter((category) => category.deleted_at === null)
        .sortBy('name'),
    [userId],
    [],
  );

  const activities = useLiveQuery(
    () =>
      db.activities
        .where('user_id')
        .equals(userId)
        .filter((activity) => activity.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const products = useLiveQuery(
    () =>
      db.products
        .where('user_id')
        .equals(userId)
        .filter((product) => product.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const usageByCategory = useMemo(() => {
    const map = new Map<string, { activities: number; products: number }>();
    for (const activity of activities) {
      const current = map.get(activity.category_id) ?? { activities: 0, products: 0 };
      current.activities += 1;
      map.set(activity.category_id, current);
    }
    for (const product of products) {
      const current = map.get(product.category_id) ?? { activities: 0, products: 0 };
      current.products += 1;
      map.set(product.category_id, current);
    }
    return map;
  }, [activities, products]);

  // Escape key, scroll lock, and optional scroll to categories section while mounted
  useEffect(() => {
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);

    const scrollTimerId =
      initialSection === 'categories'
        ? window.setTimeout(() => {
            categoriesSectionRef.current?.scrollIntoView({
              behavior: 'smooth',
              block: 'start',
            });
          }, 60)
        : undefined;

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener('keydown', handleKeyDown);
      if (scrollTimerId !== undefined) {
        window.clearTimeout(scrollTimerId);
      }
    };
  }, [onClose, initialSection]);

  const handleSaveProfile = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setProfileError(null);
    setProfileNotice(null);
    setSavingProfile(true);

    try {
      const updated = await updateProfile(userId, {
        farm_name: farmName,
        full_name: fullName.trim() || null,
        currency: currency || DEFAULT_CURRENCY,
      });
      setFarmName(updated.farm_name);
      setFullName(updated.full_name ?? '');
      setCurrency(updated.currency);
      setProfileNotice('Profile saved locally and queued for sync.');
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Could not update profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddCategory = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setCategoryError(null);
    setCategoryNotice(null);
    setAddingCategory(true);

    try {
      const created = await createCategory(userId, {
        name: newCategoryName,
        icon: selectedIcon,
      });
      setNewCategoryName('');
      setCategoryNotice(`Added "${created.name}" to your farm categories.`);
    } catch (err) {
      setCategoryError(err instanceof Error ? err.message : 'Could not add category.');
    } finally {
      setAddingCategory(false);
    }
  };

  const handleDeleteCategory = async (categoryId: string, categoryName: string) => {
    setCategoryError(null);
    setCategoryNotice(null);
    setDeletingId(categoryId);

    try {
      await softDeleteCategory(categoryId);
      setConfirmDeleteId(null);
      setCategoryNotice(`Removed "${categoryName}".`);
    } catch (err) {
      setCategoryError(err instanceof Error ? err.message : 'Could not remove category.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-40 flex items-end justify-center bg-slate-950/75 p-3 sm:items-center sm:p-4"
      style={{ paddingTop: safeTop }}
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <Glass
        variant="regular"
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-modal-title"
        className="flex max-h-[90svh] w-full max-w-xl flex-col rounded-3xl p-5 sm:p-6"
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/15 pb-4">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl border border-emerald-300/35 bg-emerald-500/25 text-emerald-200">
              <User className="h-5 w-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="profile-modal-title"
                className="truncate text-lg font-extrabold tracking-tight text-white sm:text-xl"
              >
                Owner Profile &amp; Categories
              </h2>
              <p className="truncate text-xs font-semibold text-slate-200/80 sm:text-sm">
                {userEmail ?? 'Offline farm owner account'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close profile modal"
            className="inline-flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-2xl border border-white/20 bg-white/[0.1] text-white transition-colors hover:bg-white/[0.2]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="mt-3 flex items-center gap-2 rounded-2xl border border-white/15 bg-white/[0.06] px-3 py-2 text-[11px] font-semibold text-slate-200/90">
          <Cloud className="h-3.5 w-3.5 shrink-0 text-emerald-300" aria-hidden="true" />
          <span className="truncate">{syncNote}</span>
        </div>

        <div className="mt-4 flex-1 space-y-6 overflow-y-auto pb-1">
          {ota.status === 'downloading' || ota.status === 'ready' || ota.status === 'updating' ? (
            <div
              role="status"
              className="flex items-center justify-between gap-3 rounded-2xl border border-emerald-300/30 bg-emerald-500/15 px-4 py-3"
            >
              <p className="text-sm font-bold text-emerald-100">
                {ota.status === 'downloading'
                  ? `Downloading update ${ota.version ?? ''}…`
                  : ota.status === 'updating'
                    ? 'Updating…'
                    : `Update ${ota.version ?? ''} ready`}
              </p>
              {ota.status === 'ready' ? (
                <button
                  type="button"
                  onClick={() => void applyOtaUpdate()}
                  className="min-h-11 shrink-0 cursor-pointer rounded-xl bg-emerald-500 px-4 text-sm font-extrabold text-white transition-colors hover:bg-emerald-400"
                >
                  Restart now
                </button>
              ) : null}
            </div>
          ) : null}
          <section aria-labelledby="app-updates-section-title">
            <h3
              id="app-updates-section-title"
              className="text-sm font-extrabold tracking-wide text-emerald-200 uppercase"
            >
              App Updates
            </h3>

            <div className="mt-3 space-y-2.5 rounded-2xl border border-white/15 bg-white/[0.06] p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs font-semibold text-slate-200">
                  Installed version:{' '}
                  <span className="font-extrabold text-white">
                    {ota.currentVersion ?? 'Not available on this platform'}
                  </span>
                </p>
                <button
                  type="button"
                  onClick={() => void handleCheckForUpdates()}
                  disabled={ota.status === 'checking' || otaChecking}
                  className="min-h-11 cursor-pointer rounded-xl border border-emerald-300/50 bg-emerald-500/25 px-4 py-2 text-xs font-extrabold text-emerald-50 transition-colors hover:bg-emerald-500/35 disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {ota.status === 'checking' || otaChecking
                    ? 'Checking…'
                    : 'Check for Updates'}
                </button>
              </div>

              {ota.error && (
                <p
                  role="alert"
                  className="rounded-xl border border-red-300/40 bg-red-950/60 px-3 py-2 text-xs font-semibold text-red-100"
                >
                  Update check failed: {ota.error}
                </p>
              )}

              {ota.status === 'downloading' && (
                <p className="text-xs font-semibold text-emerald-100">
                  Downloading update v{ota.version ?? '…'}…
                </p>
              )}
              {ota.status === 'updating' && (
                <p className="text-xs font-semibold text-emerald-100">Applying update…</p>
              )}
              {ota.status === 'ready' && (
                <p className="text-xs font-semibold text-emerald-100">
                  Update v{ota.version ?? ''} ready — restart the app to apply it.
                </p>
              )}
            </div>
          </section>

          <section aria-labelledby="owner-profile-section-title">
            <h3
              id="owner-profile-section-title"
              className="text-sm font-extrabold tracking-wide text-emerald-200 uppercase"
            >
              Farm Details
            </h3>

            <form onSubmit={handleSaveProfile} className="mt-3 space-y-4">
              <div className="space-y-1.5">
                <label
                  htmlFor="profile-farm-name"
                  className="block text-sm font-bold text-slate-100"
                >
                  Farm Name
                </label>
                <input
                  id="profile-farm-name"
                  type="text"
                  required
                  value={farmName}
                  onChange={(event) => setFarmName(event.target.value)}
                  placeholder="e.g. Kilimanjaro Green Farm"
                  className="min-h-12 w-full rounded-2xl border border-white/20 bg-white/[0.08] px-4 py-2.5 text-base font-semibold text-white placeholder:text-slate-300/60 focus:border-emerald-300 focus:bg-white/[0.12]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="profile-owner-name"
                  className="block text-sm font-bold text-slate-100"
                >
                  Owner Name
                </label>
                <input
                  id="profile-owner-name"
                  type="text"
                  value={fullName}
                  onChange={(event) => setFullName(event.target.value)}
                  placeholder="e.g. Asha Mwangi"
                  className="min-h-12 w-full rounded-2xl border border-white/20 bg-white/[0.08] px-4 py-2.5 text-base font-semibold text-white placeholder:text-slate-300/60 focus:border-emerald-300 focus:bg-white/[0.12]"
                />
              </div>

              <div className="space-y-2">
                <label
                  htmlFor="profile-currency"
                  className="block text-sm font-bold text-slate-100"
                >
                  Currency (Default: TZS)
                </label>
                <div className="flex flex-wrap gap-2">
                  {CURRENCY_PRESETS.map((code) => {
                    const isSelected = currency.trim().toUpperCase() === code;
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => setCurrency(code)}
                        aria-pressed={isSelected}
                        className={`min-h-11 cursor-pointer rounded-xl border px-3.5 py-2 text-sm font-extrabold transition-colors ${
                          isSelected
                            ? 'border-emerald-300 bg-emerald-500/30 text-white'
                            : 'border-white/15 bg-white/[0.08] text-slate-200 hover:bg-white/[0.15]'
                        }`}
                      >
                        {code}
                      </button>
                    );
                  })}
                </div>
                <input
                  id="profile-currency"
                  type="text"
                  maxLength={6}
                  value={currency}
                  onChange={(event) => setCurrency(event.target.value.toUpperCase())}
                  placeholder="TZS"
                  className="min-h-12 w-full rounded-2xl border border-white/20 bg-white/[0.08] px-4 py-2.5 text-base font-bold tracking-wider text-white uppercase placeholder:text-slate-300/60 focus:border-emerald-300 focus:bg-white/[0.12]"
                />
              </div>

              {profileError && (
                <div
                  role="alert"
                  className="rounded-2xl border border-red-400/55 bg-red-950/70 px-4 py-3 text-sm font-semibold text-red-100"
                >
                  {profileError}
                </div>
              )}

              {profileNotice && (
                <div
                  role="status"
                  className="flex items-center gap-2 rounded-2xl border border-emerald-300/45 bg-emerald-950/60 px-4 py-3 text-sm font-semibold text-emerald-100"
                >
                  <Check className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                  <span>{profileNotice}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={savingProfile}
                className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-300/60 bg-emerald-500 px-5 py-3 text-base font-extrabold text-slate-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Check className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{savingProfile ? 'Saving Profile…' : 'Save Profile'}</span>
              </button>
            </form>
          </section>

          <section
            ref={categoriesSectionRef}
            aria-labelledby="manage-categories-section-title"
            className="border-t border-white/15 pt-5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3
                id="manage-categories-section-title"
                className="text-sm font-extrabold tracking-wide text-emerald-200 uppercase"
              >
                Manage &amp; Add Categories
              </h3>
              <span className="rounded-full border border-white/15 bg-white/[0.08] px-3 py-1 text-xs font-bold text-slate-100">
                {categories.length} total
              </span>
            </div>

            {categoryError && (
              <div
                role="alert"
                className="mt-3 rounded-2xl border border-red-400/55 bg-red-950/70 px-4 py-3 text-sm font-semibold text-red-100"
              >
                {categoryError}
              </div>
            )}

            {categoryNotice && (
              <div
                role="status"
                className="mt-3 flex items-center gap-2 rounded-2xl border border-emerald-300/45 bg-emerald-950/60 px-4 py-3 text-sm font-semibold text-emerald-100"
              >
                <Check className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                <span>{categoryNotice}</span>
              </div>
            )}

            <ul className="mt-3 space-y-2.5">
              {categories.map((category) => {
                const usage = usageByCategory.get(category.id) ?? {
                  activities: 0,
                  products: 0,
                };
                const isUnusedCustom =
                  !category.is_default && usage.activities === 0 && usage.products === 0;
                const isConfirming = confirmDeleteId === category.id;

                return (
                  <li
                    key={category.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-white/15 bg-white/[0.08] px-3.5 py-3"
                  >
                    <div className="flex min-w-0 flex-1 items-center gap-3">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-emerald-300/35 bg-emerald-500/25 text-emerald-200">
                        <FarmIcon
                          name={category.icon ?? category.slug ?? category.name}
                          className="h-5 w-5"
                        />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-extrabold text-white sm:text-base">
                          {category.name}
                        </p>
                        <p className="text-xs font-semibold text-slate-200/75">
                          {category.is_default ? 'Starter' : 'Custom'} · {usage.activities}{' '}
                          {usage.activities === 1 ? 'activity' : 'activities'} · {usage.products}{' '}
                          {usage.products === 1 ? 'product' : 'products'}
                        </p>
                      </div>
                    </div>

                    {isUnusedCustom ? (
                      isConfirming ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={deletingId === category.id}
                            onClick={() => void handleDeleteCategory(category.id, category.name)}
                            className="min-h-11 cursor-pointer rounded-xl border border-red-300/60 bg-red-500/85 px-3 py-2 text-xs font-extrabold text-white transition-colors hover:bg-red-500 disabled:opacity-60"
                          >
                            {deletingId === category.id ? 'Removing…' : 'Confirm'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/[0.1] px-3 py-2 text-xs font-bold text-slate-100 transition-colors hover:bg-white/[0.2]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(category.id)}
                          aria-label={`Remove ${category.name} category`}
                          className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border border-red-300/40 bg-red-500/20 px-3 py-2 text-xs font-extrabold text-red-100 transition-colors hover:bg-red-500/35"
                        >
                          <Trash2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>Remove</span>
                        </button>
                      )
                    ) : (
                      <span className="rounded-xl border border-white/15 bg-white/[0.06] px-2.5 py-1 text-xs font-bold text-slate-200/85">
                        {category.is_default ? 'Default' : 'In use'}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>

            <form
              onSubmit={handleAddCategory}
              className="mt-4 space-y-4 rounded-2xl border border-white/15 bg-white/[0.06] p-4"
            >
              <p className="text-sm font-extrabold text-white">Add New Category</p>

              <div className="space-y-1.5">
                <label
                  htmlFor="new-category-name"
                  className="block text-xs font-bold tracking-wide text-slate-200 uppercase"
                >
                  Category Name
                </label>
                <input
                  id="new-category-name"
                  type="text"
                  required
                  value={newCategoryName}
                  onChange={(event) => setNewCategoryName(event.target.value)}
                  placeholder="e.g. Poultry, Beekeeping, Fishery"
                  className="min-h-12 w-full rounded-2xl border border-white/20 bg-white/[0.08] px-4 py-2.5 text-base font-semibold text-white placeholder:text-slate-300/60 focus:border-emerald-300 focus:bg-white/[0.12]"
                />
              </div>

              <div className="space-y-2">
                <p className="text-xs font-bold tracking-wide text-slate-200 uppercase">
                  Choose Icon
                </p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {CATEGORY_ICON_OPTIONS.map((option) => {
                    const isSelected = selectedIcon === option.key;
                    return (
                      <button
                        key={option.key}
                        type="button"
                        onClick={() => setSelectedIcon(option.key)}
                        aria-pressed={isSelected}
                        className={`flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs font-bold transition-colors ${
                          isSelected
                            ? 'border-emerald-300 bg-emerald-500/30 text-white'
                            : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.14]'
                        }`}
                      >
                        <FarmIcon name={option.key} className="h-4 w-4 shrink-0 text-emerald-200" />
                        <span className="truncate">{option.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <button
                type="submit"
                disabled={addingCategory || !newCategoryName.trim()}
                className="flex min-h-12 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-300/50 bg-emerald-500/25 px-4 py-3 text-sm font-extrabold text-emerald-50 transition-colors hover:bg-emerald-500/35 disabled:cursor-not-allowed disabled:opacity-55"
              >
                <Plus className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>{addingCategory ? 'Adding Category…' : 'Add Category'}</span>
              </button>
            </form>
          </section>
        </div>
      </Glass>
    </div>
  );
}

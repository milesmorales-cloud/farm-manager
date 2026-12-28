import { Capacitor } from '@capacitor/core';
import { Glass } from 'glisse';
import {
  Bell,
  LayoutDashboard,
  LogOut,
  Receipt,
  ShoppingBag,
  User,
  Users,
  WifiOff,
  type LucideIcon,
} from 'lucide-react';
import type { ReactNode, TouchEventHandler } from 'react';
import type { SyncStatus } from '../lib/sync';
import { SyncStatusBadge } from './SyncStatusBadge';
import { APP_BACKGROUND_IMAGE } from '../lib/farmActions';

export type AppTab = 'dashboard' | 'sales' | 'debtors' | 'expenses' | 'reminders';

interface NavItem {
  id: AppTab;
  label: string;
  icon: LucideIcon;
}

const NAV_ITEMS: ReadonlyArray<NavItem> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'sales', label: 'Sales', icon: ShoppingBag },
  { id: 'debtors', label: 'Debtors', icon: Users },
  { id: 'expenses', label: 'Expenses', icon: Receipt },
  { id: 'reminders', label: 'Reminders', icon: Bell },
];

export interface AppShellProps {
  farmName: string;
  ownerSubtitle: string;
  activeTab: AppTab;
  onTabChange: (tab: AppTab) => void;
  syncStatus: SyncStatus;
  pendingCount: number;
  lastSyncedAt: string | null;
  syncError: string | null;
  onSync: () => void;
  onOpenProfile: () => void;
  onSignOut: () => void;
  isOfflineSession: boolean;
  children: ReactNode;
  onTouchStart?: TouchEventHandler<HTMLElement>;
  onTouchMove?: TouchEventHandler<HTMLElement>;
  onTouchEnd?: TouchEventHandler<HTMLElement>;
  onTouchCancel?: TouchEventHandler<HTMLElement>;
}

export function AppShell({
  farmName,
  ownerSubtitle,
  activeTab,
  onTabChange,
  syncStatus,
  pendingCount,
  lastSyncedAt,
  syncError,
  onSync,
  onOpenProfile,
  onSignOut,
  isOfflineSession,
  children,
  onTouchStart,
  onTouchMove,
  onTouchEnd,
  onTouchCancel,
}: AppShellProps) {
  const isNative = Capacitor.isNativePlatform();
  const safeBottom = isNative ? 'max(env(safe-area-inset-bottom, 0px), 0.75rem)' : undefined;
  const headerPaddingTop = isNative
    ? 'max(env(safe-area-inset-top, 0px), 2.5rem)'
    : '0.75rem';
  const mainPaddingTop = isNative
    ? 'calc(max(env(safe-area-inset-top, 0px), 2.5rem) + 4.75rem)'
    : '5.5rem';

  return (
    <div
      data-theme="dark"
      className="relative min-h-svh text-slate-50"
      style={{ paddingBottom: safeBottom }}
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

      <header
        className="fixed inset-x-0 top-0 z-30 px-3 sm:px-4"
        style={{ paddingTop: headerPaddingTop }}
      >
        <Glass
          variant="regular"
          className="mx-auto flex max-w-xl flex-wrap items-center justify-between gap-2 rounded-3xl px-3.5 py-2.5"
        >
          <div className="flex min-w-0 flex-1 items-center gap-3">
            <button
              type="button"
              onClick={onOpenProfile}
              aria-label="Open Profile"
              className="flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full bg-emerald-500/20 border border-emerald-300/30 text-white transition-colors hover:bg-emerald-500/30 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-300"
            >
              <User className="h-5 w-5" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-lg font-extrabold tracking-tight text-white sm:text-xl">
                {farmName}
              </h1>
              <p className="truncate text-xs font-semibold text-slate-200/85 sm:text-sm">
                {ownerSubtitle}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <SyncStatusBadge
              status={syncStatus}
              pendingCount={pendingCount}
              lastSyncedAt={lastSyncedAt}
              onSync={onSync}
              error={syncError}
            />
            <button
              type="button"
              onClick={onSignOut}
              aria-label="Sign out"
              className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full border border-white/20 bg-white/[0.1] px-3.5 py-1.5 text-sm font-bold text-white transition-colors hover:bg-white/[0.2]"
            >
              <LogOut className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </Glass>
      </header>

      <main
        onTouchStart={onTouchStart}
        onTouchMove={onTouchMove}
        onTouchEnd={onTouchEnd}
        onTouchCancel={onTouchCancel}
        className="mx-auto flex w-full max-w-xl flex-col gap-3 px-3 pb-28 sm:px-4"
        style={{ paddingTop: mainPaddingTop }}
      >
        {isOfflineSession && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-2xl border border-amber-300/50 bg-amber-950/70 px-4 py-3 text-sm font-semibold text-amber-100"
          >
            <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden="true" />
            <span>
              Offline session active — changes are saved locally and sync automatically once
              signal returns.
            </span>
          </div>
        )}

        {syncError && syncStatus === 'error' && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-red-400/55 bg-red-950/75 px-4 py-3 text-sm font-semibold text-red-100"
          >
            <span className="min-w-0 flex-1 break-words">{syncError}</span>
            <button
              type="button"
              onClick={onSync}
              className="min-h-11 cursor-pointer rounded-xl border border-red-200/40 bg-red-500/80 px-4 py-1.5 text-xs font-extrabold text-white transition-colors hover:bg-red-500"
            >
              Retry Sync
            </button>
          </div>
        )}

        {children}
      </main>

      <nav
        aria-label="Primary navigation"
        className="fixed inset-x-0 bottom-0 z-20 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-4"
      >
        <Glass variant="regular" className="mx-auto max-w-xl rounded-3xl px-2 py-1.5">
          <ul className="grid grid-cols-5 gap-1">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const isActive = activeTab === item.id;
              return (
                <li key={item.id}>
                  <button
                    type="button"
                    onClick={() => onTabChange(item.id)}
                    aria-current={isActive ? 'page' : undefined}
                    className={`flex min-h-11 w-full cursor-pointer flex-col items-center justify-center gap-0.5 rounded-2xl border px-1 py-1 text-[11px] font-bold transition-colors sm:text-xs ${
                      isActive
                        ? 'border-emerald-300/45 bg-emerald-400/25 text-white shadow-xs'
                        : 'border-transparent bg-transparent text-slate-200/90 hover:bg-white/[0.08] hover:text-white'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span className="truncate">{item.label}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Glass>
      </nav>
    </div>
  );
}

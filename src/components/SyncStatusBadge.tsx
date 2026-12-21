import { AlertTriangle, Cloud, CloudOff, RefreshCw } from 'lucide-react';
import type { SyncStatus } from '../lib/sync';

export interface SyncStatusBadgeProps {
  status: SyncStatus;
  pendingCount: number;
  lastSyncedAt: string | null;
  onSync: () => void;
  error?: string | null;
}

function formatShortTime(iso: string | null): string {
  if (!iso) {
    return 'Never synced';
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return 'Synced';
  }
  return `Last synced ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

export function SyncStatusBadge({
  status,
  pendingCount,
  lastSyncedAt,
  onSync,
  error,
}: SyncStatusBadgeProps) {
  const isDisabled = status === 'offline' || status === 'syncing';

  const statusConfig: Record<
    SyncStatus,
    { label: string; pillClass: string }
  > = {
    idle: {
      label: pendingCount > 0 ? 'Online' : 'Synced',
      pillClass:
        'border-emerald-300/45 bg-emerald-500/20 text-emerald-50 hover:bg-emerald-500/30',
    },
    syncing: {
      label: 'Syncing…',
      pillClass: 'border-sky-300/45 bg-sky-500/25 text-sky-50',
    },
    offline: {
      label: 'Offline',
      pillClass: 'border-amber-300/50 bg-amber-500/25 text-amber-50',
    },
    error: {
      label: 'Sync Error',
      pillClass:
        'border-red-300/55 bg-red-500/25 text-red-50 hover:bg-red-500/35',
    },
  };

  const current = statusConfig[status];
  const titleText = error
    ? `${error} — Tap to retry`
    : `${formatShortTime(lastSyncedAt)} — Tap to sync`;

  return (
    <button
      type="button"
      onClick={onSync}
      disabled={isDisabled}
      title={titleText}
      aria-label={`${current.label}. ${pendingCount} pending changes. ${titleText}`}
      className={`inline-flex min-h-11 cursor-pointer items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-80 ${current.pillClass}`}
    >
      {status === 'syncing' && (
        <RefreshCw className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
      )}
      {status === 'idle' && (
        <Cloud className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
      )}
      {status === 'offline' && (
        <CloudOff className="h-4 w-4 shrink-0 text-amber-200" aria-hidden="true" />
      )}
      {status === 'error' && (
        <AlertTriangle className="h-4 w-4 shrink-0 text-red-200" aria-hidden="true" />
      )}

      <span>{current.label}</span>

      {pendingCount > 0 && (
        <span className="rounded-full bg-white px-2 py-0.5 text-xs font-extrabold text-slate-950">
          {pendingCount}
        </span>
      )}
    </button>
  );
}

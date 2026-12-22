import { useLiveQuery } from 'dexie-react-hooks';
import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  db,
  deduplicateCategoriesByName,
  seedDefaultData,
  SYNC_TABLE_ORDER,
  type SeedUser,
  type SyncQueueItem,
  type SyncTableName,
} from './db';
import { supabase } from './supabase';

export type SyncStatus = 'idle' | 'syncing' | 'offline' | 'error';

export interface SyncResult {
  skipped: boolean;
  pushed: number;
  pulled: number;
  failed: number;
  errors: string[];
  completedAt: string | null;
}

export interface UseSyncResult {
  status: SyncStatus;
  pendingCount: number;
  lastSyncedAt: string | null;
  triggerSync: () => Promise<SyncResult | null>;
  error: string | null;
}

const LAST_SYNCED_GLOBAL_KEY = 'last_synced_at';
let isSyncing = false;

function getTableCursorKey(tableName: SyncTableName): string {
  return `last_synced_at_${tableName}`;
}

function getLatestUpdatedAt(rows: Record<string, unknown>[], fallbackIso: string): string {
  let latest = '';
  for (const row of rows) {
    const value = row.updated_at;
    if (typeof value === 'string' && value > latest) {
      latest = value;
    }
  }
  return latest || fallbackIso;
}

function belongsToUser(
  table: SyncTableName,
  payload: Record<string, unknown>,
  userId: string,
): boolean {
  if (table === 'profiles') {
    return typeof payload.id !== 'string' || payload.id === userId;
  }
  return typeof payload.user_id !== 'string' || payload.user_id === userId;
}

function sanitizePushPayload(
  table: SyncTableName,
  rawPayload: Record<string, unknown>,
  userId: string,
): Record<string, unknown> {
  const base: Record<string, unknown> =
    table === 'profiles'
      ? { ...rawPayload, id: rawPayload.id ?? userId }
      : { ...rawPayload, user_id: rawPayload.user_id ?? userId };

  if (table === 'sales' && base.payment_status === 'credit') {
    base.payment_status = 'unpaid';
  }

  if (table === 'customers') {
    return {
      id: base.id,
      user_id: base.user_id,
      name: base.name,
      phone: base.phone ?? null,
      notes: base.notes ?? null,
      created_at: base.created_at,
      updated_at: base.updated_at,
      deleted_at: base.deleted_at ?? null,
    };
  }

  return base;
}

async function uploadPendingReminderPhotos(userId: string, errors: string[]): Promise<void> {
  const pendingPhotos = await db.reminder_photos
    .where('user_id')
    .equals(userId)
    .filter((photo) => !photo.uploaded)
    .toArray();

  for (const photo of pendingPhotos) {
    const { error } = await supabase.storage
      .from('reminder-photos')
      .upload(photo.storage_path, photo.blob, {
        contentType: photo.mime_type || 'image/jpeg',
        upsert: true,
      });

    if (error) {
      errors.push(`Upload reminder photo (${photo.reminder_id}): ${error.message}`);
      continue;
    }

    await db.reminder_photos.update(photo.reminder_id, {
      uploaded: true,
      updated_at: new Date().toISOString(),
    });
  }
}

export async function syncAll(userId: string, seedUser?: SeedUser): Promise<SyncResult> {
  if (!userId) {
    return {
      skipped: true,
      pushed: 0,
      pulled: 0,
      failed: 0,
      errors: [],
      completedAt: null,
    };
  }

  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return {
      skipped: true,
      pushed: 0,
      pulled: 0,
      failed: 0,
      errors: ['Device is offline'],
      completedAt: null,
    };
  }

  if (isSyncing) {
    return {
      skipped: true,
      pushed: 0,
      pulled: 0,
      failed: 0,
      errors: [],
      completedAt: null,
    };
  }

  isSyncing = true;
  let pushed = 0;
  let pulled = 0;
  let failed = 0;
  const errors: string[] = [];

  try {
    // Phase 1: Push unsynced queue rows in strict parent-first foreign-key order
    const pendingRows = await db.sync_queue
      .filter((row) => row.synced_at === null)
      .sortBy('created_at');

    const rowsByTable = new Map<SyncTableName, SyncQueueItem[]>();
    for (const row of pendingRows) {
      const bucket = rowsByTable.get(row.table_name) ?? [];
      bucket.push(row);
      rowsByTable.set(row.table_name, bucket);
    }

    for (const table of SYNC_TABLE_ORDER) {
      const tableRows = rowsByTable.get(table);
      if (!tableRows || tableRows.length === 0) {
        continue;
      }

      for (const item of tableRows) {
        if (!belongsToUser(table, item.payload, userId)) {
          continue;
        }

        const payload = sanitizePushPayload(table, item.payload, userId);

        const { error } = await supabase
          .from(table)
          .upsert(payload, { onConflict: 'id' });

        if (error) {
          failed += 1;
          errors.push(`Push ${table} (${item.record_id}): ${error.message}`);
          if (item.id !== undefined) {
            await db.sync_queue.update(item.id, {
              last_error: error.message,
              attempts: (item.attempts ?? 0) + 1,
            });
          }
          continue;
        }

        pushed += 1;
        if (item.id !== undefined) {
          await db.sync_queue.update(item.id, {
            synced_at: new Date().toISOString(),
            last_error: null,
            attempts: (item.attempts ?? 0) + 1,
          });
        }
      }
    }

    // Phase 1b: Upload any locally cached reminder label photos queued while offline
    await uploadPendingReminderPhotos(userId, errors);

    // Phase 2: Pull incremental changes for each of the 11 tables
    for (const table of SYNC_TABLE_ORDER) {
      const cursorKey = getTableCursorKey(table);
      const cursor = await db.sync_meta.get(cursorKey);

      let query = supabase.from(table).select('*');
      query = table === 'profiles' ? query.eq('id', userId) : query.eq('user_id', userId);

      if (cursor?.value) {
        query = query.gt('updated_at', cursor.value);
      }

      const { data, error } = await query.order('updated_at', { ascending: true });

      if (error) {
        failed += 1;
        errors.push(`Pull ${table}: ${error.message}`);
        continue;
      }

      const rows = (data ?? []) as Record<string, unknown>[];
      if (rows.length > 0) {
        await db.table(table).bulkPut(rows);
        pulled += rows.length;

        const nowIso = new Date().toISOString();
        const nextCursor = getLatestUpdatedAt(rows, nowIso);
        await db.sync_meta.put({
          key: cursorKey,
          value: nextCursor,
          updated_at: nowIso,
        });
      }
    }

    // Phase 3: Deduplicate categories by case-insensitive name (remote trigger seeds win)
    await deduplicateCategoriesByName(userId);

    // Phase 4: Seed local starter categories only if db.categories is still empty after pull
    const activeCategoryCount = await db.categories
      .where('user_id')
      .equals(userId)
      .filter((category) => category.deleted_at === null)
      .count();

    if (activeCategoryCount === 0) {
      await seedDefaultData(
        seedUser ?? {
          id: userId,
          email: null,
          full_name: null,
        },
      );
    }

    const completedAt = errors.length === 0 ? new Date().toISOString() : null;
    if (completedAt) {
      await db.sync_meta.put({
        key: LAST_SYNCED_GLOBAL_KEY,
        value: completedAt,
        updated_at: completedAt,
      });
    }

    return {
      skipped: false,
      pushed,
      pulled,
      failed,
      errors,
      completedAt,
    };
  } finally {
    isSyncing = false;
  }
}

export function useSync(
  userId: string | null | undefined,
  seedUser?: SeedUser,
): UseSyncResult {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [syncState, setSyncState] = useState<'idle' | 'syncing' | 'error'>('idle');
  const [error, setError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const seedUserRef = useRef<SeedUser | undefined>(seedUser);

  useEffect(() => {
    seedUserRef.current = seedUser;
  }, [seedUser]);

  const pendingCount =
    useLiveQuery(
      () => db.sync_queue.filter((row) => row.synced_at === null).count(),
      [],
      0,
    ) ?? 0;

  const lastSyncedAt =
    useLiveQuery(
      async () => {
        const entry = await db.sync_meta.get(LAST_SYNCED_GLOBAL_KEY);
        return entry?.value ?? null;
      },
      [],
      null,
    ) ?? null;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const triggerSync = useCallback(async (): Promise<SyncResult | null> => {
    if (!userId) {
      return null;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOnline(false);
      return null;
    }

    setSyncState('syncing');
    setError(null);

    try {
      const result = await syncAll(userId, seedUserRef.current);
      if (!mountedRef.current) {
        return result;
      }

      if (result.errors.length > 0) {
        setSyncState('error');
        setError(result.errors[0] ?? 'Sync failed');
      } else {
        setSyncState('idle');
        setError(null);
      }

      return result;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unexpected sync error';
      if (mountedRef.current) {
        setSyncState('error');
        setError(message);
      }
      return null;
    }
  }, [userId]);

  useEffect(() => {
    const handleOnline = () => {
      setIsOnline(true);
      if (userId) {
        void triggerSync();
      }
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, [userId, triggerSync]);

  // Native: connectivity changes (airplane mode / no signal -> mobile data)
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) {
      return;
    }
    let disposed = false;
    let handle: { remove: () => Promise<void> } | null = null;

    void Network.addListener('networkStatusChange', (status) => {
      setIsOnline(status.connected);
      if (status.connected && userId) {
        void triggerSync();
      }
    }).then((h) => {
      if (disposed) {
        void h.remove();
      } else {
        handle = h;
      }
    });

    return () => {
      disposed = true;
      if (handle) {
        void handle.remove();
      }
    };
  }, [userId, triggerSync]);

  // Auto-sync on sign-in when online
  useEffect(() => {
    if (!userId || !isOnline) {
      return;
    }

    const timerId = window.setTimeout(() => {
      void triggerSync();
    }, 0);

    return () => {
      window.clearTimeout(timerId);
    };
  }, [userId, isOnline, triggerSync]);

  const status: SyncStatus = !isOnline ? 'offline' : syncState;

  return {
    status,
    pendingCount,
    lastSyncedAt,
    triggerSync,
    error,
  };
}

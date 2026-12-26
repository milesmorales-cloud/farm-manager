import { Capacitor, CapacitorHttp } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { CapacitorUpdater, type BundleInfo } from '@capgo/capacitor-updater';
import { useSyncExternalStore } from 'react';

export type OtaStatus = 'idle' | 'checking' | 'downloading' | 'ready' | 'updating';

export interface OtaState {
  status: OtaStatus;
  version: string | null;
  /** Human-readable failure detail so the Profile can show why a check failed. */
  error?: string | null;
  /** Version currently installed in the bundle, when known. */
  currentVersion?: string | null;
}

interface OtaManifest {
  version: string;
  url: string;
  checksum: string;
}

const MANIFEST_URL = (import.meta.env.VITE_OTA_MANIFEST_URL as string | undefined)?.trim();

let state: OtaState = {
  status: 'idle',
  version: null,
  error: null,
  currentVersion: null,
};
let pendingBundle: BundleInfo | null = null;
let lastKnownVersion: string | null = null;
let lastOtaCheckMs = 0;
const listeners = new Set<() => void>();

function setState(next: OtaState): void {
  state = next;
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useOtaState(): OtaState {
  return useSyncExternalStore(subscribe, () => state);
}

/** Current OTA snapshot (for testing and non-React consumers). */
export function getOtaState(): OtaState {
  return state;
}

function isManifest(value: unknown): value is OtaManifest {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.version === 'string' && typeof record.url === 'string' &&
    typeof record.checksum === 'string' &&
    record.checksum.trim().length > 0
  );
}

/** Reads the version bundled in the native app, or null when unavailable. */
async function readCurrentVersion(): Promise<string | null> {
  if (!Capacitor.isNativePlatform()) return null;
  try {
    const { bundle, native } = await CapacitorUpdater.current();
    return bundle.version === 'builtin' ? native : bundle.version;
  } catch {
    return null;
  }
}

/**
 * Checks the hosted manifest and downloads a newer web bundle.
 * Pass `force` to bypass the 15-minute throttle (used by the manual check).
 * Failures are recorded in `state.error` rather than swallowed.
 */
export async function checkForOtaUpdate(force = false): Promise<void> {
  if (!MANIFEST_URL) return;
  // Never interrupt an in-flight download or activation
  if (state.status === 'checking' || state.status === 'downloading' || state.status === 'updating') {
    return;
  }

  const now = Date.now();
  // Auto re-checks are throttled to at most once every 15 minutes
  if (!force && now - lastOtaCheckMs < 15 * 60_000) return;
  if (!force) lastOtaCheckMs = now;

  try {
    const { connected } = await Network.getStatus();
    if (!connected) throw new Error('network offline');

    const currentVersion = await readCurrentVersion();
    lastKnownVersion = currentVersion;
    setState({ status: 'checking', version: null, error: null, currentVersion });

    // Bypass WebView CORS with CapacitorHttp when running natively. GitHub
    // Releases serves version.json as application/octet-stream, so the body
    // arrives as a string and must be parsed explicitly.
    let manifest: unknown;
    if (Capacitor.isNativePlatform()) {
      const capRes = await CapacitorHttp.get({ url: MANIFEST_URL });
      if (capRes.status < 200 || capRes.status >= 300) {
        throw new Error(`manifest HTTP ${capRes.status}`);
      }
      manifest = typeof capRes.data === 'string' ? JSON.parse(capRes.data) : capRes.data;
    } else {
      const fetchRes = await fetch(MANIFEST_URL, { cache: 'no-store' });
      if (!fetchRes.ok) throw new Error(`manifest ${fetchRes.status}`);
      manifest = await fetchRes.json();
    }

    if (!isManifest(manifest)) throw new Error('invalid manifest');

    if (manifest.version === currentVersion) {
      setState({ status: 'idle', version: null, error: null, currentVersion });
      return;
    }

    setState({ status: 'downloading', version: manifest.version });
    pendingBundle = await CapacitorUpdater.download({
      url: manifest.url,
      version: manifest.version,
      checksum: manifest.checksum,
    });
    // Immediately schedule the next launch to apply the new bundle automatically
    if (pendingBundle) {
      await CapacitorUpdater.next({ id: pendingBundle.id });
    }
    setState({ status: 'ready', version: manifest.version });
  } catch (err) {
    pendingBundle = null;
    const message = err instanceof Error ? err.message : 'Unknown error checking for updates';
    setState({ status: 'idle', version: null, error: message, currentVersion: lastKnownVersion });
  }
}

/** Activates the downloaded bundle (reloads the WebView). */
export async function applyOtaUpdate(): Promise<void> {
  if (!pendingBundle || state.status !== 'ready') return;
  const currentVersion = state.version;
  const bundleId = pendingBundle.id;
  setState({ status: 'updating', version: currentVersion });
  try {
    await CapacitorUpdater.set({ id: bundleId });
  } catch (err) {
    console.error('Failed to apply OTA update:', err);
    setState({ status: 'ready', version: currentVersion });
  }
}
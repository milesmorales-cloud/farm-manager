import { Capacitor } from '@capacitor/core';
import { Network } from '@capacitor/network';
import { CapacitorUpdater, type BundleInfo } from '@capgo/capacitor-updater';
import { useSyncExternalStore } from 'react';

export type OtaStatus = 'idle' | 'checking' | 'downloading' | 'ready' | 'updating';

export interface OtaState {
  status: OtaStatus;
  version: string | null;
}

interface OtaManifest {
  version: string;
  url: string;
}

const MANIFEST_URL = (import.meta.env.VITE_OTA_MANIFEST_URL as string | undefined)?.trim();

let state: OtaState = { status: 'idle', version: null };
let pendingBundle: BundleInfo | null = null;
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

function isManifest(value: unknown): value is OtaManifest {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record.version === 'string' && typeof record.url === 'string';
}

/** Checks the hosted manifest and downloads a newer web bundle. Fails silently. */
export async function checkForOtaUpdate(): Promise<void> {
  if (!MANIFEST_URL || !Capacitor.isNativePlatform()) return;
  if (state.status !== 'idle') return;

  try {
    const { connected } = await Network.getStatus();
    if (!connected) return;

    setState({ status: 'checking', version: null });
    const response = await fetch(MANIFEST_URL, { cache: 'no-store' });
    if (!response.ok) throw new Error(`manifest ${response.status}`);
    const manifest: unknown = await response.json();
    if (!isManifest(manifest)) throw new Error('invalid manifest');

    const { bundle, native } = await CapacitorUpdater.current();
    const currentVersion = bundle.version === 'builtin' ? native : bundle.version;
    if (manifest.version === currentVersion) {
      setState({ status: 'idle', version: null });
      return;
    }

    setState({ status: 'downloading', version: manifest.version });
    pendingBundle = await CapacitorUpdater.download({
      url: manifest.url,
      version: manifest.version,
    });
    setState({ status: 'ready', version: manifest.version });
  } catch {
    pendingBundle = null;
    setState({ status: 'idle', version: null });
  }
}

/** Activates the downloaded bundle (reloads the WebView). */
export async function applyOtaUpdate(): Promise<void> {
  if (!pendingBundle || state.status !== 'ready') return;
  setState({ status: 'updating', version: state.version });
  try {
    await CapacitorUpdater.set(pendingBundle);
  } catch {
    setState({ status: 'ready', version: state.version });
  }
}

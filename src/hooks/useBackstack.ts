import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { AppTab } from '../components/AppShell';

interface Overlay {
  id: number;
  close: () => void;
}

const overlays: Overlay[] = [];
let nextOverlayId = 1;

/**
 * Registers an open modal/drawer/lightbox so the hardware back button closes it first
 * (most recently opened overlay wins).
 */
export function useBackOverlay(open: boolean, onClose: () => void): void {
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const overlay: Overlay = { id: nextOverlayId++, close: () => closeRef.current() };
    overlays.push(overlay);
    return () => {
      const index = overlays.findIndex((item) => item.id === overlay.id);
      if (index !== -1) overlays.splice(index, 1);
    };
  }, [open]);
}

const EXIT_WINDOW_MS = 2000;

interface UseBackstackOptions {
  activeTab: AppTab;
  setActiveTab: (tab: AppTab) => void;
  categoryOpen: boolean;
  closeCategory: () => void;
}

export interface BackstackApi {
  /** Navigate to a tab, recording the current tab in the history stack. */
  navigateTab: (tab: AppTab) => void;
  showExitToast: boolean;
}

export function useBackstack(options: UseBackstackOptions): BackstackApi {
  const { setActiveTab } = options;
  const [showExitToast, setShowExitToast] = useState(false);
  const stackRef = useRef<AppTab[]>([]);
  const lastBackAtRef = useRef(0);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const latestRef = useRef(options);

  useEffect(() => {
    latestRef.current = options;
  });

  const navigateTab = useCallback(
    (tab: AppTab) => {
      const current = latestRef.current.activeTab;
      if (tab === current) return;
      if (tab === 'dashboard') {
        stackRef.current = [];
      } else {
        stackRef.current.push(current);
      }
      setActiveTab(tab);
    },
    [setActiveTab],
  );

  useEffect(() => {
    const native = Capacitor.isNativePlatform();

    /** Returns true when the press was a confirmed exit request. */
    const handleBack = (): boolean => {
      const state = latestRef.current;

      const topOverlay = overlays[overlays.length - 1];
      if (topOverlay) {
        topOverlay.close();
        return false;
      }

      if (state.categoryOpen) {
        state.closeCategory();
        return false;
      }

      if (state.activeTab !== 'dashboard') {
        const previous = stackRef.current.pop() ?? 'dashboard';
        if (previous === 'dashboard') stackRef.current = [];
        state.setActiveTab(previous);
        return false;
      }

      const now = Date.now();
      if (now - lastBackAtRef.current <= EXIT_WINDOW_MS) {
        return true;
      }
      lastBackAtRef.current = now;
      setShowExitToast(true);
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = window.setTimeout(() => setShowExitToast(false), EXIT_WINDOW_MS);
      return false;
    };

    let removeNative: (() => void) | undefined;
    let cancelled = false;
    let popHandler: (() => void) | undefined;

    if (native) {
      void CapacitorApp.addListener('backButton', () => {
        if (handleBack()) void CapacitorApp.exitApp();
      }).then((handle) => {
        if (cancelled) void handle.remove();
        else removeNative = () => void handle.remove();
      });
    } else {
      window.history.pushState({ farmBackstack: true }, '');
      popHandler = () => {
        if (handleBack()) {
          // Confirmed leave: step out of the page for real.
          window.history.back();
        } else {
          window.history.pushState({ farmBackstack: true }, '');
        }
      };
      window.addEventListener('popstate', popHandler);
    }

    return () => {
      cancelled = true;
      removeNative?.();
      if (popHandler) window.removeEventListener('popstate', popHandler);
      window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  return { navigateTab, showExitToast };
}

import '@testing-library/jest-dom';
import { vi } from 'vitest';
import React from 'react';

// Mock Capacitor
vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: vi.fn(() => false),
    getPlatform: vi.fn(() => 'web'),
  },
}));

// Mock Capacitor Updater
vi.mock('@capgo/capacitor-updater', () => ({
  CapacitorUpdater: {
    addListener: vi.fn(),
    current: vi.fn(),
    download: vi.fn(),
    next: vi.fn(),
    set: vi.fn(),
  },
}));

// Mock Dexie
vi.mock('dexie', () => {
  return {
    default: class {
      version = vi.fn().mockReturnThis();
      stores = vi.fn().mockReturnThis();
      on = vi.fn().mockReturnThis();
    },
    liveQuery: vi.fn(),
  };
});

vi.mock('dexie-react-hooks', () => ({
  useLiveQuery: vi.fn(),
}));

// Mock UI library
vi.mock('glisse', () => ({
  Glass: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => React.createElement('div', props, children),
}));

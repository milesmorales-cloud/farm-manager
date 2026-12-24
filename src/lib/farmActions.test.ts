import { describe, it, expect, vi } from 'vitest';

// Mock dexie before importing db
vi.mock('dexie', () => {
  class MockDexie {
    version() {
      return this;
    }
    stores() {
      return this;
    }
    upgrade() {
      return this;
    }
  }
  return {
    default: MockDexie,
    liveQuery: vi.fn(),
  };
});

import { formatCurrencyAmount } from '../lib/farmActions';

describe('formatCurrencyAmount', () => {
  it('formats amount with currency correctly', () => {
    expect(formatCurrencyAmount(1250, 'TZS')).toBe('TZS 1,250');
    expect(formatCurrencyAmount(0, 'USD')).toBe('USD 0');
  });
});

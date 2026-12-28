import { describe, expect, it } from 'vitest';
import { TAB_ORDER, resolveTabSwipe } from './tabSwipe';
import type { AppTab } from '../components/AppShell';

const base = { startY: 300, endY: 305, durationMs: 200, viewportWidth: 400 };
const left = (currentTab: AppTab) =>
  resolveTabSwipe({ ...base, startX: 300, endX: 150, currentTab });
const right = (currentTab: AppTab) =>
  resolveTabSwipe({ ...base, startX: 150, endX: 300, currentTab });

describe('resolveTabSwipe', () => {
  it('swipe left advances and clamps at reminders', () => {
    expect(left('dashboard')).toBe('sales');
    expect(left('sales')).toBe('debtors');
    expect(left('debtors')).toBe('expenses');
    expect(left('expenses')).toBe('reminders');
    expect(left('reminders')).toBeNull();
  });

  it('swipe right goes back and clamps at dashboard', () => {
    expect(right('reminders')).toBe('expenses');
    expect(right('expenses')).toBe('debtors');
    expect(right('debtors')).toBe('sales');
    expect(right('sales')).toBe('dashboard');
    expect(right('dashboard')).toBeNull();
  });

  it('ignores vertical scroll', () => {
    expect(
      resolveTabSwipe({ ...base, startX: 200, endX: 130, endY: 500, currentTab: 'sales' }),
    ).toBeNull();
  });

  it('ignores short jitter', () => {
    expect(resolveTabSwipe({ ...base, startX: 200, endX: 150, currentTab: 'sales' })).toBeNull();
  });

  it('ignores slow drags', () => {
    expect(
      resolveTabSwipe({ ...base, startX: 300, endX: 150, durationMs: 601, currentTab: 'sales' }),
    ).toBeNull();
  });

  it('ignores touches starting within 24px of either edge', () => {
    expect(resolveTabSwipe({ ...base, startX: 10, endX: 150, currentTab: 'sales' })).toBeNull();
    expect(resolveTabSwipe({ ...base, startX: 390, endX: 200, currentTab: 'sales' })).toBeNull();
  });

  it('exposes the tab order', () => {
    expect(TAB_ORDER).toEqual(['dashboard', 'sales', 'debtors', 'expenses', 'reminders']);
  });
});

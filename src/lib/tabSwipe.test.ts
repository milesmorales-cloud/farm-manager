import { describe, expect, it } from 'vitest';
import {
  TAB_ORDER,
  computeDragOffset,
  computeDragOpacity,
  getTabDirection,
  isHorizontalDragIntent,
  isInEdgeZone,
  resolveTabSwipe,
} from './tabSwipe';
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

describe('drag helpers', () => {
  it('getTabDirection follows tab order', () => {
    expect(getTabDirection('dashboard', 'sales')).toBe('right');
    expect(getTabDirection('reminders', 'debtors')).toBe('left');
    expect(getTabDirection('sales', 'sales')).toBeNull();
  });

  it('isHorizontalDragIntent needs distance and ratio', () => {
    expect(isHorizontalDragIntent(13, 0)).toBe(true);
    expect(isHorizontalDragIntent(12, 0)).toBe(false);
    expect(isHorizontalDragIntent(30, 25)).toBe(false);
    expect(isHorizontalDragIntent(-50, 20)).toBe(true);
  });

  it('isInEdgeZone detects 24px edges', () => {
    expect(isInEdgeZone(10, 400)).toBe(true);
    expect(isInEdgeZone(395, 400)).toBe(true);
    expect(isInEdgeZone(200, 400)).toBe(false);
  });

  it('computeDragOffset damps and rubber-bands at boundaries', () => {
    expect(computeDragOffset(-100, 'sales')).toBeCloseTo(-45);
    expect(computeDragOffset(100, 'sales')).toBeCloseTo(45);
    expect(computeDragOffset(100, 'dashboard')).toBeCloseTo(15);
    expect(computeDragOffset(-100, 'reminders')).toBeCloseTo(-15);
  });

  it('computeDragOpacity fades and clamps at 0.55', () => {
    expect(computeDragOpacity(0)).toBe(1);
    expect(computeDragOpacity(55)).toBeCloseTo(0.75, 5);
    expect(computeDragOpacity(-1000)).toBeCloseTo(0.55);
  });
});

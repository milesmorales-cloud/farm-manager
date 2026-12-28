import type { AppTab } from '../components/AppShell';

export const TAB_ORDER: readonly AppTab[] = [
  'dashboard',
  'sales',
  'debtors',
  'expenses',
  'reminders',
];

const EDGE_GUARD_PX = 24;
const MIN_DISTANCE_PX = 60;
const HORIZONTAL_RATIO = 1.5;
const MAX_DURATION_MS = 600;

export interface TabSwipeInput {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  durationMs: number;
  viewportWidth: number;
  currentTab: AppTab;
}

export function resolveTabSwipe({
  startX,
  startY,
  endX,
  endY,
  durationMs,
  viewportWidth,
  currentTab,
}: TabSwipeInput): AppTab | null {
  if (startX < EDGE_GUARD_PX || startX > viewportWidth - EDGE_GUARD_PX) return null;

  const dx = endX - startX;
  const dy = endY - startY;
  if (Math.abs(dx) < MIN_DISTANCE_PX) return null;
  if (Math.abs(dx) <= Math.abs(dy) * HORIZONTAL_RATIO) return null;
  if (durationMs > MAX_DURATION_MS) return null;

  const index = TAB_ORDER.indexOf(currentTab);
  if (index === -1) return null;
  const nextIndex = dx < 0 ? index + 1 : index - 1;
  if (nextIndex < 0 || nextIndex >= TAB_ORDER.length) return null;
  return TAB_ORDER[nextIndex];
}

const EDITABLE_SELECTOR = 'input, textarea, select, [contenteditable="true"]';

/** True when a touch began in a form control or inside a horizontally scrollable ancestor. */
export function isSwipeBlockedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(EDITABLE_SELECTOR)) return true;
  for (let el: Element | null = target; el; el = el.parentElement) {
    if (el.scrollWidth <= el.clientWidth) continue;
    const overflowX = window.getComputedStyle(el).overflowX;
    if (overflowX === 'auto' || overflowX === 'scroll') return true;
  }
  return false;
}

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

const DRAG_MIN_PX = 12;
const DRAG_HORIZONTAL_RATIO = 1.4;
const DRAG_DAMPING = 0.45;
const DRAG_RUBBER_BAND = 0.15;
const DRAG_FADE_DISTANCE_PX = 220;
const DRAG_MAX_FADE = 0.08;

export type TabDirection = 'left' | 'right';

/** Direction the incoming tab enters from: higher index enters from the right. */
export function getTabDirection(from: AppTab, to: AppTab): TabDirection | null {
  const a = TAB_ORDER.indexOf(from);
  const b = TAB_ORDER.indexOf(to);
  if (a === -1 || b === -1 || a === b) return null;
  return b > a ? 'right' : 'left';
}

/** True once a touch movement is clearly horizontal. */
export function isHorizontalDragIntent(dx: number, dy: number): boolean {
  return Math.abs(dx) > DRAG_MIN_PX && Math.abs(dx) > Math.abs(dy) * DRAG_HORIZONTAL_RATIO;
}

/** True when the touch began inside the Android edge-gesture zone. */
export function isInEdgeZone(startX: number, viewportWidth: number): boolean {
  return startX < EDGE_GUARD_PX || startX > viewportWidth - EDGE_GUARD_PX;
}

/** Damped finger-follow offset; rubber-banded when no tab exists in the drag direction. */
export function computeDragOffset(dx: number, currentTab: AppTab): number {
  const index = TAB_ORDER.indexOf(currentTab);
  const nextIndex = dx < 0 ? index + 1 : index - 1;
  const atBoundary = index === -1 || nextIndex < 0 || nextIndex >= TAB_ORDER.length;
  return dx * (atBoundary ? DRAG_RUBBER_BAND : DRAG_DAMPING);
}

/** Opacity of the tab content while dragged by offsetPx. */
export function computeDragOpacity(offsetPx: number): number {
  return 1 - Math.min(Math.abs(offsetPx) / DRAG_FADE_DISTANCE_PX, DRAG_MAX_FADE);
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

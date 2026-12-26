import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import { db, type Reminder } from './db';

export function isNativePlatform(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

/** Deterministic positive 31-bit integer ID derived from the reminder UUID (FNV-1a). */
export function reminderNotificationId(reminderId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < reminderId.length; i += 1) {
    hash ^= reminderId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) & 0x7fffffff;
}

const REMINDER_CHANNEL_ID = 'farm_reminders_v2';
const NOTIFICATION_SMALL_ICON = 'ic_stat_farm';
const NOTIFICATION_ICON_COLOR = '#10B981';

type ReminderNotificationSource = Pick<
  Reminder,
  'id' | 'title' | 'instructions' | 'reminder_type' | 'due_at' | 'is_completed' | 'deleted_at'
> &
  Partial<Pick<Reminder, 'activity_id' | 'recurrence_days'>>;

const TYPE_LABELS: Record<Reminder['reminder_type'], string> = {
  vaccine: 'Vaccine',
  medicine: 'Medicine',
  fertilizer: 'Fertilizer',
  harvest: 'Harvest',
  other: 'Farm',
};

export interface ReminderNotificationContext {
  activityName?: string | null;
  categoryName?: string | null;
}

export function formatReminderNotification(
  reminder: Pick<Reminder, 'title' | 'instructions' | 'reminder_type'> &
    Partial<Pick<Reminder, 'recurrence_days'>>,
  context: ReminderNotificationContext = {},
): { title: string; body: string; largeBody: string } {
  const label = TYPE_LABELS[reminder.reminder_type] ?? 'Farm';
  const instructions = reminder.instructions?.trim() || '';
  const category = context.categoryName?.trim() || '';
  const activity = context.activityName?.trim() || '';
  const scope = [category, activity].filter(Boolean).join(' · ');

  const title = `${label} Reminder: ${reminder.title}`;
  const preview = [scope, instructions].filter(Boolean).join(' — ');
  const body = preview || 'Due now — tap to open reminder';

  const lines: string[] = [];
  if (scope) lines.push(scope);
  if (instructions) lines.push(`Instructions: ${instructions}`);
  if (reminder.recurrence_days && reminder.recurrence_days > 0) {
    lines.push(
      `Repeats every ${reminder.recurrence_days} ${reminder.recurrence_days === 1 ? 'day' : 'days'}`,
    );
  }
  lines.push('Tap to view details & label photo in Farm Manager');
  return { title, body, largeBody: lines.join('\n') };
}

export async function ensureReminderChannel(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') {
    return;
  }
  await LocalNotifications.createChannel({
    id: REMINDER_CHANNEL_ID,
    name: 'Farm Reminders',
    description: 'Alerts for vaccines, medicines, fertilizer, and harvests',
    importance: 5,
    visibility: 1,
    vibration: true,
  });
}

async function loadReminderContext(
  activityId: string | null | undefined,
): Promise<ReminderNotificationContext> {
  if (!activityId) return {};
  try {
    const activity = await db.activities.get(activityId);
    if (!activity) return {};
    const category = await db.categories.get(activity.category_id);
    return { activityName: activity.name, categoryName: category?.name };
  } catch {
    return {};
  }
}

async function buildSchedule(at: Date): Promise<{ at: Date; allowWhileIdle?: boolean }> {
  try {
    const status = await LocalNotifications.checkExactNotificationSetting();
    if (status.exact_alarm === 'granted') {
      return { at, allowWhileIdle: true };
    }
  } catch {
    // Not available on this platform/version: use inexact schedule
  }
  return { at };
}

export async function sendTestNotification(): Promise<{ ok: boolean; error?: string }> {
  if (!isNativePlatform()) {
    return { ok: false, error: 'Test alerts are only available in the Android app.' };
  }
  try {
    let granted = (await LocalNotifications.checkPermissions()).display === 'granted';
    if (!granted) {
      granted = (await LocalNotifications.requestPermissions()).display === 'granted';
    }
    if (!granted) {
      return { ok: false, error: 'Notification permission denied. Enable it in system settings.' };
    }
    await ensureReminderChannel();
    const at = new Date(Date.now() + 5000);
    await LocalNotifications.schedule({
      notifications: [
        {
          id: 2147483000,
          title: 'Vaccine Reminder: deworm dairy herd',
          body: 'Livestock · cows — 2ml per kg',
          largeBody:
            'Livestock · cows\nInstructions: 2ml per kg\nTap to view details & label photo in Farm Manager',
          channelId: REMINDER_CHANNEL_ID,
          smallIcon: NOTIFICATION_SMALL_ICON,
          iconColor: NOTIFICATION_ICON_COLOR,
          schedule: await buildSchedule(at),
        },
      ],
    });
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Failed to schedule test alert.' };
  }
}

export async function scheduleReminderNotification(
  reminder: ReminderNotificationSource,
): Promise<void> {
  if (reminder.is_completed || reminder.deleted_at) {
    return;
  }
  const dueAt = new Date(reminder.due_at);
  if (Number.isNaN(dueAt.getTime())) {
    return;
  }
  if (!isNativePlatform()) {
    // Web: reminders surface in-app; the Web Notification fallback is handled elsewhere.
    return;
  }

  try {
    const perm = await LocalNotifications.checkPermissions();
    let granted = perm.display === 'granted';
    if (!granted) {
      granted = (await LocalNotifications.requestPermissions()).display === 'granted';
    }
    if (!granted || dueAt.getTime() <= Date.now()) {
      return;
    }
    await ensureReminderChannel();
    const context = await loadReminderContext(reminder.activity_id);
    const { title, body, largeBody } = formatReminderNotification(reminder, context);
    const schedule = await buildSchedule(dueAt);
    await LocalNotifications.schedule({
      notifications: [
        {
          id: reminderNotificationId(reminder.id),
          title,
          body,
          largeBody,
          channelId: REMINDER_CHANNEL_ID,
          smallIcon: NOTIFICATION_SMALL_ICON,
          iconColor: NOTIFICATION_ICON_COLOR,
          extra: { reminderId: reminder.id },
          schedule,
        },
      ],
    });
  } catch {
    // Never let notification failures break reminder workflows
  }
}

export async function cancelReminderNotification(reminderId: string): Promise<void> {
  if (!isNativePlatform()) {
    return;
  }
  try {
    await LocalNotifications.cancel({
      notifications: [{ id: reminderNotificationId(reminderId) }],
    });
  } catch {
    // Ignore
  }
}

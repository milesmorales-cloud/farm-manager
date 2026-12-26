import { Capacitor } from '@capacitor/core';
import { LocalNotifications } from '@capacitor/local-notifications';
import type { Reminder } from './db';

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

const REMINDER_CHANNEL_ID = 'farm_reminders';

export async function ensureReminderChannel(): Promise<void> {
  if (Capacitor.getPlatform() !== 'android') {
    return;
  }
  await LocalNotifications.createChannel({
    id: REMINDER_CHANNEL_ID,
    name: 'Farm Reminders',
    description: 'Alerts for vaccines, medicines, fertilizer, and harvests',
    importance: 4,
    visibility: 1,
    vibration: true,
  });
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
          title: 'Farm Manager test alert',
          body: 'Reminders are working.',
          channelId: REMINDER_CHANNEL_ID,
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
  reminder: Pick<Reminder, 'id' | 'title' | 'instructions' | 'reminder_type' | 'due_at' | 'is_completed' | 'deleted_at'>,
): Promise<void> {
  if (reminder.is_completed || reminder.deleted_at) {
    return;
  }
  const dueAt = new Date(reminder.due_at);
  if (Number.isNaN(dueAt.getTime())) {
    return;
  }
  const body = reminder.instructions?.trim() || `${reminder.reminder_type} reminder`;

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
    const schedule = await buildSchedule(dueAt);
    await LocalNotifications.schedule({
      notifications: [
        {
          id: reminderNotificationId(reminder.id),
          title: reminder.title,
          body,
          channelId: REMINDER_CHANNEL_ID,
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

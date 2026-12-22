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
    await LocalNotifications.schedule({
      notifications: [
        {
          id: reminderNotificationId(reminder.id),
          title: reminder.title,
          body,
          schedule: { at: dueAt, allowWhileIdle: true },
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

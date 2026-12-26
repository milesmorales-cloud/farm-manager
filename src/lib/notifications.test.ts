import { describe, expect, it, vi } from 'vitest';

vi.mock('./db', () => ({ db: {} }));
import { formatReminderNotification } from './notifications';

describe('formatReminderNotification', () => {
  it('builds title, compact body and expanded body with full context', () => {
    const r = formatReminderNotification(
      { title: 'deworm dairy herd', instructions: '2ml per kg', reminder_type: 'vaccine', recurrence_days: 30 },
      { categoryName: 'Livestock', activityName: 'cows' },
    );
    expect(r.title).toBe('Vaccine Reminder: deworm dairy herd');
    expect(r.body).toBe('Livestock · cows — 2ml per kg');
    expect(r.largeBody).toBe(
      'Livestock · cows\nInstructions: 2ml per kg\nRepeats every 30 days\nTap to view details & label photo in Farm Manager',
    );
  });

  it('falls back when there is no activity or instructions', () => {
    const r = formatReminderNotification({ title: 'Check fence', instructions: null, reminder_type: 'other' });
    expect(r.title).toBe('Farm Reminder: Check fence');
    expect(r.body).toBe('Due now — tap to open reminder');
    expect(r.largeBody).toBe('Tap to view details & label photo in Farm Manager');
  });
});

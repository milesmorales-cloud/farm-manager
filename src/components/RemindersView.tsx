import { Capacitor } from '@capacitor/core';
import { useLiveQuery } from 'dexie-react-hooks';
import { Glass } from 'glisse';
import { useBackOverlay } from '../hooks/useBackstack';
import {
  AlertCircle,
  Bell,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  FileText,
  Image as ImageIcon,
  Pill,
  Plus,
  Repeat,
  Sprout,
  Syringe,
  Trash2,
  Wheat,
  X,
  type LucideIcon,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { sendTestNotification } from '../lib/notifications';
import { db, type Activity, type Category, type Reminder, type ReminderType } from '../lib/db';
import {
  attachReminderPhoto,
  completeReminder,
  createReminder,
  resolveReminderPhotoUrl,
  softDeleteReminder,
} from '../lib/opsActions';

const REMINDER_DRAFT_KEY = 'farm_manager_reminder_draft';
const CAMERA_RETURN_KEY = 'farm_manager_camera_return';

const markCameraLaunch = () => {
  try {
    localStorage.setItem(CAMERA_RETURN_KEY, String(Date.now()));
  } catch {
    // best-effort
  }
};

const clearCameraFlag = () => {
  try {
    localStorage.removeItem(CAMERA_RETURN_KEY);
  } catch {
    // best-effort
  }
};

interface ReminderDraft {
  title: string;
  reminderType: ReminderType;
  activityId: string;
  dueAt: string;
  recurrenceDays: string;
  instructions: string;
}

function loadReminderDraft(): Partial<ReminderDraft> | null {
  try {
    const raw = localStorage.getItem(REMINDER_DRAFT_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Partial<ReminderDraft>) : null;
  } catch {
    return null;
  }
}

type ReminderStatusFilter = 'upcoming' | 'overdue' | 'completed';

const REMINDER_TYPES: ReadonlyArray<{
  value: ReminderType;
  label: string;
  icon: LucideIcon;
  badgeClass: string;
}> = [
  {
    value: 'vaccine',
    label: 'Vaccine',
    icon: Syringe,
    badgeClass: 'border-sky-300/40 bg-sky-500/20 text-sky-100',
  },
  {
    value: 'fertilizer',
    label: 'Fertilizer',
    icon: Sprout,
    badgeClass: 'border-emerald-300/40 bg-emerald-500/20 text-emerald-100',
  },
  {
    value: 'medicine',
    label: 'Medicine',
    icon: Pill,
    badgeClass: 'border-violet-300/40 bg-violet-500/20 text-violet-100',
  },
  {
    value: 'harvest',
    label: 'Harvest',
    icon: Wheat,
    badgeClass: 'border-amber-300/40 bg-amber-500/20 text-amber-100',
  },
  {
    value: 'other',
    label: 'Other',
    icon: Bell,
    badgeClass: 'border-white/25 bg-white/10 text-slate-100',
  },
];

const RECURRENCE_PRESETS: ReadonlyArray<{ days: number; label: string }> = [
  { days: 7, label: '7d' },
  { days: 30, label: '30d' },
  { days: 90, label: '90d' },
];

function getDefaultDueAtLocal(): string {
  const tomorrow = new Date();
  tomorrow.setDate(tomorrow.getDate() + 1);
  tomorrow.setHours(8, 0, 0, 0);
  const year = tomorrow.getFullYear();
  const month = String(tomorrow.getMonth() + 1).padStart(2, '0');
  const day = String(tomorrow.getDate()).padStart(2, '0');
  const hours = String(tomorrow.getHours()).padStart(2, '0');
  const minutes = String(tomorrow.getMinutes()).padStart(2, '0');
  return `${year}-${month}-${day}T${hours}:${minutes}`;
}

function formatDueTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return date.toLocaleString([], {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function describeRelativeDue(dueIso: string, nowMs: number): string {
  const dueMs = new Date(dueIso).getTime();
  if (Number.isNaN(dueMs)) return '';
  const diffMs = dueMs - nowMs;
  const absHours = Math.round(Math.abs(diffMs) / (1000 * 60 * 60));
  const absDays = Math.round(Math.abs(diffMs) / (1000 * 60 * 60 * 24));

  if (diffMs < 0) {
    if (absHours < 1) return 'Overdue (<1h)';
    if (absHours < 24) return `Overdue ${absHours}h`;
    return `Overdue ${absDays}d`;
  }
  if (absHours < 1) return 'Due in <1h';
  if (absHours < 24) return `In ${absHours}h`;
  return `In ${absDays}d`;
}

function ReminderPhotoPreview({
  reminder,
  onOpenLightbox,
}: {
  reminder: Reminder;
  onOpenLightbox: (url: string, title: string) => void;
}) {
  const photoKey = `${reminder.id}:${reminder.photo_url ?? ''}`;
  const [state, setState] = useState<{
    key: string;
    url: string | null;
    source: 'local' | 'remote' | null;
  }>({ key: '', url: null, source: null });

  useEffect(() => {
    let active = true;
    let revokeUrl: string | null = null;

    void resolveReminderPhotoUrl(reminder).then((resolved) => {
      if (!active) {
        if (resolved?.isObjectUrl) {
          URL.revokeObjectURL(resolved.url);
        }
        return;
      }
      if (resolved) {
        if (resolved.isObjectUrl) {
          revokeUrl = resolved.url;
        }
        setState({ key: photoKey, url: resolved.url, source: resolved.source });
      } else {
        setState({ key: photoKey, url: null, source: null });
      }
    });

    return () => {
      active = false;
      if (revokeUrl) {
        URL.revokeObjectURL(revokeUrl);
      }
    };
  }, [reminder, photoKey]);

  const loading = state.key !== photoKey;
  const photoUrl = state.key === photoKey ? state.url : null;
  const source = state.key === photoKey ? state.source : null;

  if (loading) {
    return (
      <div className="flex h-36 items-center justify-center rounded-xl border border-white/15 bg-slate-950/60 text-xs font-semibold text-slate-300">
        Loading label photo…
      </div>
    );
  }

  if (!photoUrl) {
    return (
      <div className="flex items-center gap-2 rounded-xl border border-dashed border-white/20 bg-slate-950/50 px-3 py-2.5 text-xs font-semibold text-slate-300">
        <ImageIcon className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
        <span>Label photo synced in cloud — connect to the internet to load preview.</span>
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => onOpenLightbox(photoUrl, reminder.title)}
        aria-label={`Enlarge label photo for ${reminder.title}`}
        className="block w-full cursor-pointer rounded-xl border border-white/20 bg-slate-950/60 p-1.5 text-left transition-colors hover:border-emerald-300/60"
      >
        <img
          src={photoUrl}
          alt={`Dosage / label instructions for ${reminder.title}`}
          className="max-h-56 w-full rounded-lg object-contain"
        />
      </button>
      <p className="text-[11px] font-semibold text-slate-300/80">
        Tap photo to zoom · {source === 'local' ? 'Cached offline' : 'Loaded from cloud'}
      </p>
    </div>
  );
}

export interface RemindersViewProps {
  userId: string;
}

export default function RemindersView({ userId }: RemindersViewProps) {
  const [statusFilter, setStatusFilter] = useState<ReminderStatusFilter>('upcoming');
  const [typeFilter, setTypeFilter] = useState<ReminderType | 'all'>('all');
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [lightbox, setLightbox] = useState<{ url: string; title: string } | null>(null);
  const isNative = Capacitor.isNativePlatform();
  const safeTop = isNative ? 'max(env(safe-area-inset-top, 0px), 2.5rem)' : undefined;
  useBackOverlay(lightbox !== null, () => setLightbox(null));

  // Create form state
  const [initialDraft] = useState(loadReminderDraft);
  const [activityId, setActivityId] = useState(initialDraft?.activityId ?? '');
  const [reminderType, setReminderType] = useState<ReminderType>(
    initialDraft?.reminderType ?? 'vaccine',
  );
  const [title, setTitle] = useState(initialDraft?.title ?? '');
  const [dueAt, setDueAt] = useState<string>(
    () => initialDraft?.dueAt || getDefaultDueAtLocal(),
  );
  const [recurrenceDays, setRecurrenceDays] = useState(initialDraft?.recurrenceDays ?? '');
  const [instructions, setInstructions] = useState(initialDraft?.instructions ?? '');
  const [draftRestored] = useState(initialDraft !== null);
  const cardPhotoInputRef = useRef<HTMLInputElement | null>(null);
  const cardPhotoTargetRef = useRef<string | null>(null);
  const [photoFile, setPhotoFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [formSuccess, setFormSuccess] = useState<string | null>(null);
  const [testFeedback, setTestFeedback] = useState<{ ok: boolean; message: string } | null>(null);
  const [testing, setTesting] = useState(false);

  async function handleTestAlert() {
    setTesting(true);
    const result = await sendTestNotification();
    setTestFeedback({
      ok: result.ok,
      message: result.ok
        ? 'Test alert scheduled — lock or background the app for 5 seconds'
        : (result.error ?? 'Could not schedule test alert.'),
    });
    setTesting(false);
  }
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Live clock tick (once per minute) so overdue status stays current
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  useEffect(() => {
    const intervalId = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(intervalId);
  }, []);

  // Derive & revoke selected file preview URL cleanly
  const photoPreviewUrl = useMemo(
    () => (photoFile ? URL.createObjectURL(photoFile) : null),
    [photoFile],
  );
  useEffect(() => {
    if (!photoPreviewUrl) return;
    return () => URL.revokeObjectURL(photoPreviewUrl);
  }, [photoPreviewUrl]);

  // Escape key closes lightbox
  useEffect(() => {
    if (!lightbox) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLightbox(null);
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [lightbox]);

  const categories = useLiveQuery(
    () =>
      db.categories
        .where('user_id')
        .equals(userId)
        .filter((c) => c.deleted_at === null)
        .sortBy('name'),
    [userId],
    [],
  );

  const activities = useLiveQuery(
    () =>
      db.activities
        .where('user_id')
        .equals(userId)
        .filter((a) => a.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const reminders = useLiveQuery(
    () =>
      db.reminders
        .where('user_id')
        .equals(userId)
        .filter((r) => r.deleted_at === null)
        .toArray(),
    [userId],
    [],
  );

  const categoryById = useMemo(
    () => new Map(categories.map((c) => [c.id, c])),
    [categories],
  );
  const activityById = useMemo(
    () => new Map(activities.map((a) => [a.id, a])),
    [activities],
  );

  const groupedActivities = useMemo(() => {
    const groups = new Map<string, { category: Category; items: Activity[] }>();
    for (const activity of activities) {
      const cat = categoryById.get(activity.category_id);
      if (!cat) continue;
      const existing = groups.get(cat.id) ?? { category: cat, items: [] };
      existing.items.push(activity);
      groups.set(cat.id, existing);
    }
    for (const group of groups.values()) {
      group.items.sort((a, b) => a.name.localeCompare(b.name));
    }
    return Array.from(groups.values()).sort((a, b) =>
      a.category.name.localeCompare(b.category.name),
    );
  }, [activities, categoryById]);

  const counts = useMemo(() => {
    let upcoming = 0;
    let overdue = 0;
    let completed = 0;

    for (const reminder of reminders) {
      if (reminder.is_completed) {
        completed += 1;
      } else {
        const dueMs = new Date(reminder.due_at).getTime();
        if (!Number.isNaN(dueMs) && dueMs < nowMs) {
          overdue += 1;
        } else {
          upcoming += 1;
        }
      }
    }

    return { upcoming, overdue, completed };
  }, [reminders, nowMs]);

  const visibleReminders = useMemo(() => {
    return reminders
      .filter((reminder) => {
        if (typeFilter !== 'all' && reminder.reminder_type !== typeFilter) {
          return false;
        }
        const dueMs = new Date(reminder.due_at).getTime();
        const isOverdue = !reminder.is_completed && !Number.isNaN(dueMs) && dueMs < nowMs;
        if (statusFilter === 'completed') return reminder.is_completed;
        if (statusFilter === 'overdue') return isOverdue;
        return !reminder.is_completed && !isOverdue;
      })
      .sort((a, b) => {
        if (statusFilter === 'completed') {
          return (b.completed_at ?? b.updated_at).localeCompare(a.completed_at ?? a.updated_at);
        }
        return a.due_at.localeCompare(b.due_at);
      });
  }, [reminders, typeFilter, statusFilter, nowMs]);

  useEffect(() => {
    const draft: ReminderDraft = {
      title,
      reminderType,
      activityId,
      dueAt,
      recurrenceDays,
      instructions,
    };
    try {
      if (title.trim() || instructions.trim() || recurrenceDays.trim()) {
        localStorage.setItem(REMINDER_DRAFT_KEY, JSON.stringify(draft));
      } else {
        localStorage.removeItem(REMINDER_DRAFT_KEY);
      }
    } catch {
      // Storage unavailable; draft persistence is best-effort.
    }
  }, [title, reminderType, activityId, dueAt, recurrenceDays, instructions]);

  const clearDraft = () => {
    clearCameraFlag();
    try {
      localStorage.removeItem(REMINDER_DRAFT_KEY);
    } catch {
      // ignore
    }
    setTitle('');
    setActivityId('');
    setRecurrenceDays('');
    setInstructions('');
    setDueAt(getDefaultDueAtLocal());
    clearPhoto();
    setFormError(null);
  };

  const openCardPhotoPicker = (reminderId: string) => {
    cardPhotoTargetRef.current = reminderId;
    cardPhotoInputRef.current?.click();
  };

  const handleCardPhotoSelect = async (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.target;
    const file = input.files?.[0] ?? null;
    const reminderId = cardPhotoTargetRef.current;
    cardPhotoTargetRef.current = null;
    if (!file || !reminderId) return;
    setFormError(null);
    setFormSuccess(null);
    setBusyId(reminderId);
    try {
      await attachReminderPhoto(userId, reminderId, file);
      setFormSuccess('Label photo saved (available offline).');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not save photo.');
    } finally {
      input.value = '';
      setBusyId(null);
    }
  };

  const handlePhotoSelect = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setPhotoFile(file);
    clearCameraFlag();
  };

  const clearPhoto = () => {
    setPhotoFile(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleCreateReminder = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFormError(null);
    setFormSuccess(null);

    if (!title.trim()) {
      setFormError('Enter a reminder title (e.g., Newcastle vaccine booster).');
      return;
    }
    if (!dueAt) {
      setFormError('Choose a due date and time.');
      return;
    }

    const parsedRecurrence = recurrenceDays.trim() ? Number(recurrenceDays) : null;
    if (parsedRecurrence !== null && (!Number.isFinite(parsedRecurrence) || parsedRecurrence <= 0)) {
      setFormError('Recurrence must be a positive number of days.');
      return;
    }

    setSaving(true);
    try {
      await createReminder(userId, {
        activity_id: activityId || null,
        title,
        reminder_type: reminderType,
        due_at: dueAt,
        recurrence_days: parsedRecurrence,
        instructions: instructions || null,
        photoFile,
      });

      clearCameraFlag();
      try {
        localStorage.removeItem(REMINDER_DRAFT_KEY);
      } catch {
        // ignore
      }
      setTitle('');
      setRecurrenceDays('');
      setInstructions('');
      setDueAt(getDefaultDueAtLocal());
      clearPhoto();
      setFormSuccess(
        photoFile
          ? 'Reminder saved with compressed label photo (available offline).'
          : 'Reminder scheduled.',
      );
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not create reminder.');
    } finally {
      setSaving(false);
    }
  };

  const handleComplete = async (reminder: Reminder) => {
    setFormError(null);
    setFormSuccess(null);
    setBusyId(reminder.id);
    try {
      const { nextReminder } = await completeReminder(userId, reminder.id);
      if (nextReminder) {
        setFormSuccess(
          `Completed "${reminder.title}" · Next cycle scheduled for ${formatDueTimestamp(nextReminder.due_at)}.`,
        );
      } else {
        setFormSuccess(`Marked "${reminder.title}" as done.`);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not complete reminder.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setFormError(null);
    setFormSuccess(null);
    setBusyId(id);
    try {
      await softDeleteReminder(id);
      setConfirmDeleteId(null);
      setFormSuccess('Reminder deleted.');
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Could not delete reminder.');
    } finally {
      setBusyId(null);
    }
  };

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const getTypeMeta = (type: ReminderType) =>
    REMINDER_TYPES.find((item) => item.value === type) ?? REMINDER_TYPES[4];

  return (
    <div className="flex flex-col gap-3">
      {/* Create Reminder Form */}
      <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
        <div className="mb-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bell className="h-5 w-5 shrink-0 text-emerald-300" aria-hidden="true" />
            <h2 className="text-base font-extrabold tracking-tight text-white">
              Schedule Farm Reminder
            </h2>
          </div>
          {counts.overdue > 0 && (
            <span className="rounded-full bg-rose-500 px-2.5 py-0.5 text-xs font-extrabold text-white">
              {counts.overdue} overdue
            </span>
          )}
        </div>

        {isNative && (
          <div className="mb-3">
            <button
              type="button"
              disabled={testing}
              onClick={() => void handleTestAlert()}
              className="min-h-11 cursor-pointer rounded-xl border border-emerald-300/50 bg-emerald-500/20 px-3 text-xs font-extrabold text-emerald-100 hover:bg-emerald-500/30 focus-visible:ring-2 focus-visible:ring-emerald-300 focus-visible:outline-none disabled:opacity-50"
            >
              Test Alert (5s)
            </button>
            {testFeedback && (
              <p
                role="status"
                className={`mt-2 text-xs font-semibold ${testFeedback.ok ? 'text-emerald-200' : 'text-rose-200'}`}
              >
                {testFeedback.message}
              </p>
            )}
          </div>
        )}

        {formError && (
          <div
            role="alert"
            className="mb-3 rounded-2xl border border-rose-400/60 bg-rose-950/80 px-3.5 py-2.5 text-xs font-semibold text-rose-100"
          >
            {formError}
          </div>
        )}
        {formSuccess && (
          <div
            role="status"
            className="mb-3 flex items-center gap-2 rounded-2xl border border-emerald-300/50 bg-emerald-950/80 px-3.5 py-2.5 text-xs font-semibold text-emerald-100"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
            <span>{formSuccess}</span>
          </div>
        )}

        <form onSubmit={(e) => void handleCreateReminder(e)} className="space-y-2.5">
          {/* Type selector */}
          <div>
            <p className="mb-1.5 text-xs font-bold tracking-wide text-slate-200/85 uppercase">
              Reminder Type
            </p>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {REMINDER_TYPES.map((item) => {
                const Icon = item.icon;
                const active = reminderType === item.value;
                return (
                  <button
                    key={item.value}
                    type="button"
                    onClick={() => setReminderType(item.value)}
                    className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-extrabold transition-colors ${
                      active
                        ? 'border-emerald-300/60 bg-emerald-500/25 text-white'
                        : 'border-white/15 bg-white/[0.06] text-slate-200/85 hover:bg-white/[0.12]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="reminder-title"
                className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
              >
                Title
              </label>
              <input
                id="reminder-title"
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g., Deworm dairy herd, Apply CAN top-dress"
                className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="reminder-activity"
                className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
              >
                Activity (Optional)
              </label>
              <select
                id="reminder-activity"
                value={activityId}
                onChange={(e) => setActivityId(e.target.value)}
                className="min-h-11 w-full cursor-pointer rounded-xl border border-white/20 bg-slate-900/90 px-3.5 py-2 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
              >
                <option value="">General / Whole Farm</option>
                {groupedActivities.map((group) => (
                  <optgroup key={group.category.id} label={group.category.name}>
                    {group.items.map((activity) => (
                      <option key={activity.id} value={activity.id}>
                        {activity.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="reminder-due"
                className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
              >
                Due Date &amp; Time
              </label>
              <input
                id="reminder-due"
                type="datetime-local"
                required
                value={dueAt}
                onChange={(e) => setDueAt(e.target.value)}
                className="min-h-10 w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white focus:border-emerald-300/70 focus:outline-none"
              />
            </div>

            <div>
              <label
                htmlFor="reminder-recurrence"
                className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
              >
                Recurrence (Every X Days)
              </label>
              <div className="flex items-center gap-1.5">
                <input
                  id="reminder-recurrence"
                  type="number"
                  min="1"
                  step="1"
                  value={recurrenceDays}
                  onChange={(e) => setRecurrenceDays(e.target.value)}
                  placeholder="One-time"
                  className="min-h-10 min-w-0 flex-1 rounded-xl border border-white/20 bg-white/[0.06] px-3 py-1.5 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
                />
                {RECURRENCE_PRESETS.map((preset) => (
                  <button
                    key={preset.days}
                    type="button"
                    onClick={() =>
                      setRecurrenceDays(
                        recurrenceDays === String(preset.days) ? '' : String(preset.days),
                      )
                    }
                    className={`min-h-11 cursor-pointer rounded-xl border px-2.5 py-2 text-xs font-extrabold transition-colors ${
                      recurrenceDays === String(preset.days)
                        ? 'border-emerald-300/60 bg-emerald-500/25 text-white'
                        : 'border-white/15 bg-white/[0.06] text-slate-200 hover:bg-white/[0.12]'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Instructions / Dosage Tag */}
          <div>
            <label
              htmlFor="reminder-instructions"
              className="mb-1.5 block text-xs font-bold tracking-wide text-slate-200/85 uppercase"
            >
              Instructions / Dosage Tag (Optional)
            </label>
            <textarea
              id="reminder-instructions"
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="e.g., 2ml per 10kg body weight subcutaneously · Withdraw milk 48h"
              className="w-full rounded-xl border border-white/20 bg-white/[0.06] px-3 py-2 text-sm font-semibold text-white placeholder:text-slate-400 focus:border-emerald-300/70 focus:outline-none"
            />
          </div>

          {/* Camera-ready label photo picker */}
          <div>
            <p className="mb-1.5 text-xs font-bold tracking-wide text-slate-200/85 uppercase">
              Label / Medicine Photo (Optional · Saved Offline)
            </p>
            <input
              ref={fileInputRef}
              id="reminder-photo-input"
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handlePhotoSelect}
              className="sr-only"
            />
            <input
              id="reminder-photo-pick-input"
              type="file"
              accept="image/*"
              onChange={handlePhotoSelect}
              className="sr-only"
            />

            {photoPreviewUrl && photoFile ? (
              <div className="flex items-center gap-3 rounded-2xl border border-emerald-300/40 bg-emerald-950/35 p-2.5">
                <img
                  src={photoPreviewUrl}
                  alt="Selected label preview"
                  className="h-16 w-16 shrink-0 rounded-xl border border-white/15 object-cover"
                />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-extrabold text-white">{photoFile.name}</p>
                  <p className="mt-0.5 text-[11px] font-semibold text-emerald-200">
                    Auto-resized to ≤1024px JPEG for offline preview &amp; cloud backup
                  </p>
                </div>
                <button
                  type="button"
                  onClick={clearPhoto}
                  aria-label="Remove selected photo"
                  className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white hover:bg-rose-500/30"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-2">
                <label
                  htmlFor="reminder-photo-input"
                  onClick={markCameraLaunch}
                  className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-300/50 bg-emerald-500/10 px-3 py-2.5 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/20"
                >
                  <Camera className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Take Photo</span>
                </label>
                <label
                  htmlFor="reminder-photo-pick-input"
                  onClick={markCameraLaunch}
                  className="flex min-h-12 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-300/50 bg-emerald-500/10 px-3 py-2.5 text-xs font-extrabold text-emerald-100 transition-colors hover:bg-emerald-500/20"
                >
                  <ImageIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Choose Photo</span>
                </label>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={saving}
            className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-2xl border border-emerald-300/50 bg-emerald-500/30 px-4 py-2 text-sm font-extrabold text-white transition-colors hover:bg-emerald-500/40 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{saving ? 'Saving Reminder…' : 'Save Reminder'}</span>
          </button>
          {(draftRestored || title || instructions) && (
            <button
              type="button"
              onClick={clearDraft}
              className="flex min-h-11 w-full cursor-pointer items-center justify-center rounded-2xl border border-white/20 bg-white/[0.08] px-4 py-2 text-xs font-extrabold text-white transition-colors hover:bg-white/[0.15]"
            >
              Clear Draft
            </button>
          )}
        </form>
      </Glass>

      {/* Filters & Reminder List */}
      <Glass variant="regular" className="rounded-3xl p-3.5 sm:p-4">
        {/* Status Filter Pills */}
        <div
          role="tablist"
          aria-label="Reminder status filters"
          className="grid grid-cols-3 gap-2"
        >
          {(
            [
              { id: 'upcoming', label: 'Upcoming', count: counts.upcoming },
              { id: 'overdue', label: 'Overdue', count: counts.overdue, urgent: counts.overdue > 0 },
              { id: 'completed', label: 'Completed', count: counts.completed },
            ] as const
          ).map((pill) => {
            const active = statusFilter === pill.id;
            const urgent = 'urgent' in pill && pill.urgent;
            return (
              <button
                key={pill.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setStatusFilter(pill.id)}
                className={`flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-2xl border px-3 py-2 text-xs font-extrabold transition-colors sm:text-sm ${
                  active
                    ? pill.id === 'overdue'
                      ? 'border-rose-400/70 bg-rose-500/30 text-white'
                      : 'border-emerald-300/55 bg-emerald-500/25 text-white'
                    : 'border-white/15 bg-white/[0.06] text-slate-200/85 hover:bg-white/[0.12]'
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold ${
                    urgent ? 'bg-rose-500 text-white' : 'bg-white/15 text-white'
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Type Filter Chips */}
        <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filter by type">
          <button
            type="button"
            onClick={() => setTypeFilter('all')}
            className={`min-h-11 cursor-pointer rounded-xl border px-3 py-1.5 text-xs font-extrabold transition-colors ${
              typeFilter === 'all'
                ? 'border-emerald-300/55 bg-emerald-500/25 text-white'
                : 'border-white/15 bg-white/[0.05] text-slate-200/85 hover:bg-white/[0.1]'
            }`}
          >
            All Types
          </button>
          {REMINDER_TYPES.map((item) => {
            const Icon = item.icon;
            const active = typeFilter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => setTypeFilter(item.value)}
                className={`inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-extrabold transition-colors ${
                  active
                    ? 'border-emerald-300/55 bg-emerald-500/25 text-white'
                    : 'border-white/15 bg-white/[0.05] text-slate-200/85 hover:bg-white/[0.1]'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Reminder Cards */}
        <div className="mt-3">
          {visibleReminders.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/25 bg-white/[0.06] p-6 text-center text-sm font-semibold text-slate-200">
              {statusFilter === 'overdue'
                ? 'No overdue reminders. You are right on schedule!'
                : statusFilter === 'completed'
                  ? 'No completed reminders yet.'
                  : 'No upcoming reminders match this filter.'}
            </div>
          ) : (
            <ul className="space-y-3">
              {visibleReminders.map((reminder) => {
                const typeMeta = getTypeMeta(reminder.reminder_type);
                const TypeIcon = typeMeta.icon;
                const activity = reminder.activity_id
                  ? activityById.get(reminder.activity_id)
                  : null;
                const category = activity ? categoryById.get(activity.category_id) : null;
                const dueMs = new Date(reminder.due_at).getTime();
                const isOverdue =
                  !reminder.is_completed && !Number.isNaN(dueMs) && dueMs < nowMs;
                const isDueSoon =
                  !reminder.is_completed &&
                  !isOverdue &&
                  !Number.isNaN(dueMs) &&
                  dueMs - nowMs <= 24 * 60 * 60 * 1000;
                const hasDetails = Boolean(reminder.instructions || reminder.photo_url);
                const isExpanded = Boolean(expandedIds[reminder.id]);
                const isConfirming = confirmDeleteId === reminder.id;
                const isBusy = busyId === reminder.id;

                return (
                  <li
                    key={reminder.id}
                    className={`rounded-2xl border p-3 ${
                      isOverdue
                        ? 'border-rose-400/60 bg-rose-950/35'
                        : reminder.is_completed
                          ? 'border-white/10 bg-white/[0.04]'
                          : 'border-white/15 bg-white/[0.08]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span
                            className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[11px] font-extrabold ${typeMeta.badgeClass}`}
                          >
                            <TypeIcon className="h-3 w-3 shrink-0" aria-hidden="true" />
                            <span>{typeMeta.label}</span>
                          </span>

                          {reminder.is_completed ? (
                            <span className="rounded-full border border-emerald-300/40 bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-200">
                              Completed
                            </span>
                          ) : isOverdue ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-500 px-2.5 py-0.5 text-[11px] font-extrabold text-white">
                              <AlertCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>{describeRelativeDue(reminder.due_at, nowMs)}</span>
                            </span>
                          ) : isDueSoon ? (
                            <span className="rounded-full bg-amber-400 px-2.5 py-0.5 text-[11px] font-extrabold text-slate-950">
                              {describeRelativeDue(reminder.due_at, nowMs)}
                            </span>
                          ) : (
                            <span className="rounded-full border border-emerald-300/35 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-extrabold text-emerald-200">
                              {describeRelativeDue(reminder.due_at, nowMs)}
                            </span>
                          )}

                          {reminder.recurrence_days && (
                            <span className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[11px] font-bold text-slate-200">
                              <Repeat className="h-3 w-3 shrink-0" aria-hidden="true" />
                              <span>Every {reminder.recurrence_days}d</span>
                            </span>
                          )}
                        </div>

                        <h3
                          className={`mt-2 text-base font-extrabold ${
                            reminder.is_completed ? 'text-slate-300 line-through' : 'text-white'
                          }`}
                        >
                          {reminder.title}
                        </h3>

                        <div className="mt-1 flex flex-wrap items-center gap-2 text-xs font-semibold text-slate-300/85">
                          <span className="inline-flex items-center gap-1">
                            <Clock className="h-3.5 w-3.5 text-emerald-300/80" aria-hidden="true" />
                            {formatDueTimestamp(reminder.due_at)}
                          </span>
                          {activity && (
                            <span className="rounded-lg border border-white/15 bg-white/[0.08] px-2 py-0.5 text-[11px] font-bold text-slate-100">
                              {category ? `${category.name} · ` : ''}
                              {activity.name}
                            </span>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDeleteId(isConfirming ? null : reminder.id)
                        }
                        aria-label={`Delete reminder ${reminder.title}`}
                        className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/15 bg-white/[0.06] text-slate-300 transition-colors hover:border-rose-400/50 hover:bg-rose-500/20 hover:text-rose-100"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>

                    {/* Action Row: Expandable Instructions/Photo + One-tap Mark Done */}
                    <div className="mt-3 flex flex-wrap items-center gap-2">
                      {!reminder.is_completed && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleComplete(reminder)}
                          className="inline-flex min-h-11 flex-1 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-emerald-300/50 bg-emerald-500/25 px-3.5 py-2 text-xs font-extrabold text-emerald-50 transition-colors hover:bg-emerald-500/35 disabled:opacity-50"
                        >
                          <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                          <span>
                            {isBusy
                              ? 'Updating…'
                              : reminder.recurrence_days
                                ? `Mark Done (+${reminder.recurrence_days}d)`
                                : 'Mark Done'}
                          </span>
                        </button>
                      )}

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => openCardPhotoPicker(reminder.id)}
                        aria-label={`${reminder.photo_url ? 'Change' : 'Add'} label photo for ${reminder.title}`}
                        className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.08] px-3.5 py-2 text-xs font-extrabold text-white transition-colors hover:bg-white/[0.15] disabled:opacity-50"
                      >
                        <Camera className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                        <span>{reminder.photo_url ? 'Change Photo' : 'Add Photo'}</span>
                      </button>

                      {hasDetails && (
                        <button
                          type="button"
                          aria-expanded={isExpanded}
                          onClick={() => toggleExpanded(reminder.id)}
                          className="inline-flex min-h-11 cursor-pointer items-center justify-center gap-1.5 rounded-xl border border-white/20 bg-white/[0.08] px-3.5 py-2 text-xs font-extrabold text-white transition-colors hover:bg-white/[0.15]"
                        >
                          {reminder.photo_url ? (
                            <ImageIcon className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                          ) : (
                            <FileText className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
                          )}
                          <span>
                            {reminder.instructions && reminder.photo_url
                              ? 'Instructions & Label'
                              : reminder.photo_url
                                ? 'Label Photo'
                                : 'Instructions Tag'}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
                          )}
                        </button>
                      )}
                    </div>

                    {/* Expanded Instructions Tag + Label Photo */}
                    {hasDetails && isExpanded && (
                      <div className="mt-3 space-y-3 rounded-2xl border border-emerald-300/30 bg-slate-950/60 p-3">
                        {reminder.instructions && (
                          <div>
                            <p className="text-[11px] font-extrabold tracking-wide text-emerald-200 uppercase">
                              Instructions / Dosage Tag
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed font-semibold text-slate-100">
                              {reminder.instructions}
                            </p>
                          </div>
                        )}
                        {reminder.photo_url && (
                          <ReminderPhotoPreview
                            reminder={reminder}
                            onOpenLightbox={(url, photoTitle) =>
                              setLightbox({ url, title: photoTitle })
                            }
                          />
                        )}
                      </div>
                    )}

                    {/* Confirm delete */}
                    {isConfirming && (
                      <div className="mt-2.5 flex items-center justify-between gap-2 rounded-xl border border-rose-400/50 bg-rose-950/70 px-3 py-2">
                        <span className="text-xs font-bold text-rose-100">
                          Delete this reminder?
                        </span>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="min-h-11 cursor-pointer rounded-xl border border-white/20 bg-white/10 px-3 py-1 text-xs font-bold text-white"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleDelete(reminder.id)}
                            className="min-h-11 cursor-pointer rounded-xl border border-rose-300/60 bg-rose-500/80 px-3 py-1 text-xs font-extrabold text-white hover:bg-rose-500 disabled:opacity-50"
                          >
                            Delete
                          </button>
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Glass>

      <input
        ref={cardPhotoInputRef}
        type="file"
        accept="image/*"
        onChange={(e) => void handleCardPhotoSelect(e)}
        className="sr-only"
        aria-label="Choose label photo for reminder"
        tabIndex={-1}
      />

      {/* Fullscreen Photo Lightbox */}
      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Label photo for ${lightbox.title}`}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/90 p-4"
          style={{ paddingTop: safeTop }}
          onClick={() => setLightbox(null)}
        >
          <div
            className="flex max-h-full max-w-2xl flex-col gap-3 rounded-3xl border border-white/20 bg-slate-900 p-4 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-3">
              <p className="truncate text-sm font-extrabold text-white">{lightbox.title}</p>
              <button
                type="button"
                onClick={() => setLightbox(null)}
                aria-label="Close photo preview"
                className="flex min-h-11 min-w-11 shrink-0 cursor-pointer items-center justify-center rounded-xl border border-white/20 bg-white/10 text-white hover:bg-white/20"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            <img
              src={lightbox.url}
              alt={`Enlarged label for ${lightbox.title}`}
              className="max-h-[75svh] w-full rounded-2xl object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
}

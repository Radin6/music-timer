export interface SessionRecord {
  at: number; // completion timestamp
  minutes: number;
  task: string;
}

const KEY = 'focus-timer:history';
const MAX = 1000;

export function loadHistory(): SessionRecord[] {
  try {
    const raw = localStorage.getItem(KEY);
    const list: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? (list as SessionRecord[]) : [];
  } catch {
    return [];
  }
}

export function addSession(record: SessionRecord): SessionRecord[] {
  const list = [...loadHistory(), record].slice(-MAX);
  try {
    localStorage.setItem(KEY, JSON.stringify(list));
  } catch {
    /* ignore */
  }
  return list;
}

const dayKey = (d: Date) => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

export function summarize(list: SessionRecord[], now = new Date()) {
  const days = new Set(list.map((r) => dayKey(new Date(r.at))));
  const today = dayKey(now);
  const todays = list.filter((r) => dayKey(new Date(r.at)) === today);

  // A streak stays alive until the end of today even if today has no session yet.
  let streak = 0;
  const cursor = new Date(now);
  if (!days.has(today)) cursor.setDate(cursor.getDate() - 1);
  while (days.has(dayKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }

  return {
    todayCount: todays.length,
    todayMinutes: todays.reduce((sum, r) => sum + r.minutes, 0),
    streak,
  };
}

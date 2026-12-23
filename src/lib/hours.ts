import type { PlaceHours } from './types';

/** Opening hours (migration 017): formatting and "open now" in the place's own time zone. */

export const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
const SHORT = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const DAY = 1440;
const WEEK = 7 * DAY;
export const DEFAULT_TZ = 'Asia/Makassar';

const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));

/** "06:30" → "6:30 AM", "12:00" → "12 PM"; a close at "00:00"/"24:00" reads "midnight". */
export function fmtTime(t: string, isClose = false): string {
  const m = toMin(t) % DAY;
  if (isClose && m === 0) return 'midnight';
  const h = Math.floor(m / 60);
  const min = m % 60;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${min ? `:${String(min).padStart(2, '0')}` : ''} ${h < 12 ? 'AM' : 'PM'}`;
}

/** One day's hours as text: "6:30 AM – 11 PM", "Closed", "Open 24 hours". */
export function fmtHoursDay(ranges: [string, string][] | undefined): string {
  if (!ranges || ranges.length === 0) return 'Closed';
  if (ranges.length === 1 && ranges[0][0] === '00:00' && (ranges[0][1] === '24:00' || ranges[0][1] === '00:00')) return 'Open 24 hours';
  return ranges.map(([o, c]) => `${fmtTime(o)} – ${fmtTime(c, true)}`).join(', ');
}

/** Weekday (0 = Monday) and minutes since midnight at `now` in `tz`. */
export function localNow(now: Date, tz: string = DEFAULT_TZ): { day: number; min: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  } catch {
    parts = new Intl.DateTimeFormat('en-GB', { timeZone: DEFAULT_TZ, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  }
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  return { day: Math.max(0, SHORT.indexOf(get('weekday'))), min: (Number(get('hour')) % 24) * 60 + Number(get('minute')) };
}

export function hasDays(h: PlaceHours | null | undefined): h is PlaceHours & { days: [string, string][][] } {
  return Boolean(h && Array.isArray(h.days) && h.days.length === 7);
}

/** Open intervals across two weeks, in minutes from Monday 00:00, joined where one runs into the next. */
function intervals(days: [string, string][][]): [number, number][] {
  const out: [number, number][] = [];
  for (let w = 0; w < 2; w++) {
    days.forEach((ranges, d) => {
      for (const [o, c] of ranges) {
        const s = w * WEEK + d * DAY + toMin(o);
        let e = w * WEEK + d * DAY + toMin(c);
        if (e <= s) e += DAY;
        out.push([s, e]);
      }
    });
  }
  out.sort((a, b) => a[0] - b[0]);
  const merged: [number, number][] = [];
  for (const iv of out) {
    const last = merged[merged.length - 1];
    if (last && iv[0] <= last[1]) last[1] = Math.max(last[1], iv[1]);
    else merged.push([...iv]);
  }
  return merged;
}

export interface OpenState {
  open: boolean;
  /** "Closes 11 PM", "Opens tomorrow 7 AM", "Open 24 hours", "Temporarily closed". */
  text: string;
}

/** Whether the place is open at `now` (in its own time zone), and when that changes. Null when hours are unknown. */
export function openState(h: PlaceHours | null | undefined, now: Date): OpenState | null {
  if (h?.status === 'temporarily_closed') return { open: false, text: 'Temporarily closed' };
  if (h?.status === 'permanently_closed') return { open: false, text: 'Permanently closed' };
  if (!hasDays(h)) return null;
  const { day, min } = localNow(now, h.tz);
  const n = WEEK + day * DAY + min; // second week, so intervals from the week before are covered
  const ivs = intervals(h.days);
  if (ivs.length === 0) return { open: false, text: 'Closed all week' };
  const cur = ivs.find(([s, e]) => s <= n && n < e);
  const at = (m: number) => {
    const d = Math.floor(m / DAY) % 7;
    const t = m % DAY;
    const hhmm = `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
    return { d, hhmm };
  };
  if (cur) {
    if (cur[1] - cur[0] >= WEEK) return { open: true, text: 'Open 24 hours' };
    const { d, hhmm } = at(cur[1]);
    const label = fmtTime(hhmm, true);
    const daysAhead = Math.floor(cur[1] / DAY) - Math.floor(n / DAY);
    // Past midnight into the early hours still reads as tonight ("Closes 3 AM"); further out names the day.
    return { open: true, text: daysAhead <= 1 ? `Closes ${label}` : `Closes ${SHORT[d]} ${label}` };
  }
  const next = ivs.find(([s]) => s > n);
  if (!next) return { open: false, text: 'Closed' };
  const { d, hhmm } = at(next[0]);
  const daysAhead = Math.floor(next[0] / DAY) - Math.floor(n / DAY);
  const when = daysAhead === 0 ? '' : daysAhead === 1 ? 'tomorrow ' : `${SHORT[d]} `;
  return { open: false, text: `Opens ${when}${fmtTime(hhmm)}` };
}

/** "Bali" for Asia/Makassar, else the zone's city. */
export function zoneLabel(tz: string | undefined): string {
  const z = tz || DEFAULT_TZ;
  if (z === 'Asia/Makassar') return 'Bali';
  return z.split('/').pop()!.replace(/_/g, ' ');
}

// Weeks run Monday to Sunday in Europe/Oslo. Dates are plain YYYY-MM-DD strings.

const DAY = 86_400_000;
const WEEKDAYS: Record<string, number> = { Mon: 0, Tue: 1, Wed: 2, Thu: 3, Fri: 4, Sat: 5, Sun: 6 };

const osloFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "Europe/Oslo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
});

/** Today's date in Oslo, and its weekday (0 = Monday). */
export function osloToday(now: Date): { ymd: string; weekday: number } {
  const parts = Object.fromEntries(osloFormat.formatToParts(now).map((p) => [p.type, p.value]));
  return { ymd: `${parts.year}-${parts.month}-${parts.day}`, weekday: WEEKDAYS[parts.weekday] };
}

export function addDays(ymd: string, days: number): string {
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d) + days * DAY).toISOString().slice(0, 10);
}

/** The Monday of the week containing `now`. */
export function weekStart(now: Date): string {
  const { ymd, weekday } = osloToday(now);
  return addDays(ymd, -weekday);
}

/** ISO week number of the week starting on `monday`. */
export function weekNumber(monday: string): number {
  const thursday = new Date(addDays(monday, 3) + "T00:00:00Z");
  const yearStart = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  return Math.floor((thursday.getTime() - yearStart) / DAY / 7) + 1;
}

/** Windows offered on the analytics page (days). The database accepts 1..365; the page offers these three. */
export const WINDOWS = [7, 30, 90] as const;
export const WINDOW_DEFAULT = 30;

/** The query param is untrusted: anything that is not exactly one of the offered windows gets the default. */
export function parseWindow(raw: string | string[] | undefined): number {
  if (typeof raw !== 'string') return WINDOW_DEFAULT;
  const n = WINDOWS.find((w) => String(w) === raw);
  return n ?? WINDOW_DEFAULT;
}

/** Upper bound for a chart axis: 1, 2 or 5 times a power of ten, at least 1 (so an all-zero chart still has a range). */
export function niceMax(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 1;
  const pow = 10 ** Math.floor(Math.log10(max));
  for (const m of [1, 2, 5, 10]) if (max <= m * pow) return m * pow;
  return 10 * pow;
}

/** Bar heights in whole pixels for an axis of 0..axisMax; non-zero values are at least 1px tall. */
export function barHeights(values: number[], plotHeight: number, axisMax: number): number[] {
  const top = axisMax > 0 ? axisMax : 1;
  return values.map((v) => (Number.isFinite(v) && v > 0 ? Math.min(plotHeight, Math.max(1, Math.round((v / top) * plotHeight))) : 0));
}

export function formatMinutes(minutes: number | null): string {
  if (minutes == null || !Number.isFinite(minutes) || minutes < 0) return 'no data';
  const total = Math.round(minutes);
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m} min`;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export const formatRate = (rate: number): string => `${Math.round(rate * 100)}%`;

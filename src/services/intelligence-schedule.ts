/** Fixed UTC slots: manual refreshes never move the automatic schedule. */
export function intelligenceSchedule(last: number, now = Date.now(), intervalMinutes = 360, anchor = process.env.WATCH_FIRST_SCAN_AT) {
  const interval = intervalMinutes * 60_000;
  const first = Date.parse(anchor ?? "");
  if (!Number.isFinite(first)) return { due: now - last >= interval, nextAt: new Date(Math.max(now, last + interval)).toISOString() };
  if (now < first) return { due: false, nextAt: new Date(first).toISOString() };
  const slot = first + Math.floor((now - first) / interval) * interval;
  return { due: last < slot, nextAt: new Date(last < slot ? slot : slot + interval).toISOString() };
}

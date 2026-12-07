// NYSE and Nasdaq hours in New York time. Tokens trade all day; this says whether the shares behind them do.
// Extend both lists before 2028.
const HOLIDAYS = ['2026-12-25', '2027-01-01', '2027-01-18', '2027-02-15', '2027-03-26', '2027-05-31', '2027-06-18', '2027-07-05', '2027-09-06', '2027-11-25', '2027-12-24'];
const EARLY_CLOSE = ['2026-12-24', '2027-11-26'];

const FORMAT = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hourCycle: 'h23' });

export type Session = { state: 'open' | 'extended' | 'closed'; label: string };

export function usMarketSession(now = new Date()): Session | null {
  const part = Object.fromEntries(FORMAT.formatToParts(now).map(item => [item.type, item.value]));
  const date = `${part.year}-${part.month}-${part.day}`;
  if (date >= '2028') return null;
  const minute = Number(part.hour) * 60 + Number(part.minute);
  const trading = part.weekday !== 'Sat' && part.weekday !== 'Sun' && !HOLIDAYS.includes(date);
  const close = EARLY_CLOSE.includes(date) ? 13 * 60 : 16 * 60;
  if (trading && minute >= 9 * 60 + 30 && minute < close) return { state: 'open', label: 'US market open' };
  if (trading && minute >= 4 * 60 && minute < 9 * 60 + 30) return { state: 'extended', label: 'US pre-market' };
  if (trading && minute >= close && minute < 20 * 60) return { state: 'extended', label: 'US after hours' };
  return { state: 'closed', label: 'US market closed' };
}

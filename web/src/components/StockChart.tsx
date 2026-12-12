import { useEffect, useState, type PointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ChartCandlestick, ChartLine } from 'lucide-react';
import { candleQuery } from '../lib/candle-query';
import { chainMeta } from '../lib/chains';
import { usd } from '../lib/format';

// Range -> candle size asked from the server, and how far back to show.
const RANGES = { '1D': ['15m', 86400000], '1W': ['1H', 7 * 86400000], '1M': ['4H', 30 * 86400000] } as const;
type Range = keyof typeof RANGES;

export type Bar = { time: number; open: number; high: number; low: number; close: number; volume: number };

const when = (time: number) => new Date(time).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Merges neighbouring candles so each one stays wide enough to read. */
function group(bars: Bar[], most: number) {
  const size = Math.ceil(bars.length / most);
  if (size <= 1) return bars;
  const out: Bar[] = [];
  // Grouped from the newest end, so the last candle is always complete up to now.
  for (let end = bars.length; end > 0; end -= size) {
    const part = bars.slice(Math.max(0, end - size), end);
    out.unshift({ time: part[0].time, open: part[0].open, close: part[part.length - 1].close, high: Math.max(...part.map(b => b.high)), low: Math.min(...part.map(b => b.low)), volume: part.reduce((sum, b) => sum + b.volume, 0) });
  }
  return out;
}

export type Source = { chain: string; address: string };

// Below this many candles there is nothing to read.
const ENOUGH = 30;
// A candle never gets wider than one slot of this many.
const SLOTS = 48;

function toBars(rows: string[][] | undefined, length: number) {
  const all: Bar[] = (rows ?? [])
    .map(row => ({ time: Number(row[0]), open: Number(row[1]), high: Number(row[2]), low: Number(row[3]), close: Number(row[4]), volume: Number(row[6] ?? 0) || 0 }))
    .filter(b => b.time > 0 && b.open > 0 && b.high > 0 && b.low > 0 && b.close > 0)
    .sort((a, b) => a.time - b.time);
  return all.length ? all.filter(b => b.time >= all[all.length - 1].time - length) : [];
}

const covered = (bars: Bar[]) => (bars.length > 1 ? bars[bars.length - 1].time - bars[0].time : 0);

/** Candles of the chosen market, or of the next one when its history is too thin. Every market follows the same share. */
export function useStockCandles(sources: Source[], bar: string, length: number, share?: { ticker: string; bar: string }) {
  // The share's own price history comes first. The token's pool is only a backup, because new listings trade too little to draw a chart.
  const stock = useQuery({
    queryKey: ['stock-candles', share?.ticker, share?.bar],
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/markets/stock-candles?ticker=${encodeURIComponent(share!.ticker)}&bar=${share!.bar}`, { signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]) });
      if (!response.ok) throw new Error('Share price history unavailable');
      return (await response.json()).candles as string[][];
    },
    enabled: !!share, staleTime: 30000, refetchInterval: 60000, retry: 1,
  });
  const shareBars = toBars(stock.data, length);
  // Daily bars over a month are about 23, enough for a weekly and monthly change.
  const real = !!share && shareBars.length >= (share.bar === '1D' ? 15 : ENOUGH);
  const usable = (bars: Bar[]) => bars.length >= ENOUGH && covered(bars) >= length * .6;
  const options = (index: number, enabled: boolean) => {
    const source = sources[Math.min(index, sources.length - 1)];
    return { ...candleQuery(source.chain, source.address, bar), enabled: enabled && !real && !(share && stock.isLoading) && index < sources.length, refetchInterval: 15000, retry: 2, retryDelay: 2000 };
  };
  const first = useQuery(options(0, true));
  const firstBars = toBars(first.data, length);
  const second = useQuery(options(1, !first.isLoading && !usable(firstBars)));
  const secondBars = sources.length > 1 ? toBars(second.data, length) : [];
  const third = useQuery(options(2, !first.isLoading && !usable(firstBars) && !second.isLoading && sources.length > 1 && !usable(secondBars)));
  const thirdBars = sources.length > 2 ? toBars(third.data, length) : [];

  if (real) return { bars: shareBars, from: null, real: true, loading: false };
  const found = [firstBars, secondBars, thirdBars];
  const good = found.findIndex(usable);
  // Nobody has the full range (a new listing): take the longest.
  const best = good >= 0 ? good : found.reduce((pick, bars, i) => (covered(bars) > covered(found[pick]) ? i : pick), 0);
  return { bars: found[best], from: best > 0 ? sources[best] : null, real: false, loading: (!!share && stock.isLoading) || first.isLoading || (!found[best].length && (second.isLoading || third.isLoading)) };
}

/** One chart for the stock page: the same range buttons drive the line and the candles. */
export function StockChart({ sources, ticker, onHover }: { sources: Source[]; ticker?: string; onHover: (point: { time: string; price: number } | null) => void }) {
  const [range, setRange] = useState<Range>('1D');
  const [candles, setCandles] = useState(false);
  const [at, setAt] = useState<number | null>(null);
  const [bar, length] = RANGES[range];
  const { bars: shown, from, loading, real } = useStockCandles(sources, bar, length, ticker ? { ticker, bar } : undefined);
  // A stock that barely traded today opens on the week instead, until a range is picked by hand.
  const [picking, setPicking] = useState(true);
  useEffect(() => {
    if (picking && range === '1D' && !loading && shown.length < ENOUGH) setRange('1W');
  }, [picking, range, loading, shown.length]);
  const bars = candles ? group(shown, window.matchMedia('(max-width: 767px)').matches ? 48 : 100) : shown;
  const enough = bars.length > 1;

  // A single stray wick must not flatten everything else.
  const bodyLow = Math.min(...bars.map(b => Math.min(b.open, b.close))), bodyHigh = Math.max(...bars.map(b => Math.max(b.open, b.close)));
  const room = (bodyHigh - bodyLow) * .4;
  const low = candles ? Math.max(Math.min(...bars.map(b => b.low)), bodyLow - room) : Math.min(...bars.map(b => b.close));
  const high = candles ? Math.min(Math.max(...bars.map(b => b.high)), bodyHigh + room) : Math.max(...bars.map(b => b.close));
  const span = high - low || 1;
  const floor = candles ? 76 : 94;
  const y = (price: number) => 4 + (1 - (price - low) / span) * (floor - 4);
  // Short histories sit at the right edge with normal candle widths instead of stretching across.
  const slots = candles ? Math.max(bars.length, SLOTS) : bars.length;
  const x = (index: number) => ((slots - bars.length + index + .5) / slots) * 100;
  const path = bars.map((b, i) => `${x(i).toFixed(2)},${y(b.close).toFixed(2)}`).join(' ');
  const up = enough && bars[bars.length - 1].close >= bars[0].close;
  const loudest = Math.max(...bars.map(b => b.volume), 1);
  const picked = at != null && enough ? bars[Math.min(at, bars.length - 1)] : null;
  const read = picked ?? bars[bars.length - 1];

  function move(event: PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const index = Math.max(0, Math.min(bars.length - 1, Math.floor(((event.clientX - box.left) / box.width) * slots) - (slots - bars.length)));
    setAt(index);
    onHover({ time: when(bars[index].time), price: bars[index].close });
  }
  const leave = () => { setAt(null); onHover(null); };
  const choose = (next: () => void) => { leave(); next(); };

  return <section className="stx-chart" aria-label="Price chart">
    {candles && enough && <dl className="stx-ohlcv">
      {([['O', read.open], ['H', read.high], ['L', read.low], ['C', read.close]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{usd(value)}</dd></div>)}
      <div><dt>Vol</dt><dd>{usd(read.volume, { compact: true })}</dd></div>
    </dl>}
    {!enough ? <div className="stx-plot is-empty">{loading ? 'Loading chart…' : 'No price history for this range.'}</div>
      : <div className={'stx-plot ' + (candles ? 'is-candles' : up ? 'is-up' : 'is-down')} onPointerMove={move} onPointerDown={move} onPointerLeave={leave} role="img" aria-label={`Price over ${range}: low ${usd(low)}, high ${usd(high)}`}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {candles ? bars.map((b, i) => {
            const width = (100 / slots) * .64, left = x(i) - width / 2;
            return <g key={b.time} className={b.close >= b.open ? 'stx-rise' : 'stx-fall'}>
              <line x1={x(i)} x2={x(i)} y1={y(b.high)} y2={y(b.low)} />
              <rect x={left} width={width} y={y(Math.max(b.open, b.close))} height={Math.max(.5, Math.abs(y(b.open) - y(b.close)))} />
              <rect className="stx-volume" x={left} width={width} y={100 - (b.volume / loudest) * 18} height={(b.volume / loudest) * 18} />
            </g>;
          }) : <>
            <defs><linearGradient id="stx-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stopColor="currentColor" stopOpacity=".22" /><stop offset="1" stopColor="currentColor" stopOpacity="0" /></linearGradient></defs>
            <polygon points={`${x(0)},100 ${path} ${x(bars.length - 1)},100`} fill="url(#stx-fill)" />
            <polyline points={path} />
          </>}
        </svg>
        {candles && [high, (high + low) / 2, low].map(price => <span key={price} className="stx-level" style={{ top: y(price) + '%' }}>{usd(price)}</span>)}
        {picked && <i className="stx-cross" style={{ left: x(at!) + '%' }} />}
        {picked && !candles && <i className="stx-dot" style={{ left: x(at!) + '%', top: y(picked.close) + '%' }} />}
      </div>}
    {real && enough && <p className="stx-source">Chart of the share price, including pre-market and after-hours. The token trades around the clock, so its price can differ.</p>}
    {from && enough && <p className="stx-source">Chart from the {chainMeta(from.chain).short} market, this one has too few trades.</p>}
    <div className="stx-controls">
      <div role="group" aria-label="Range">{(Object.keys(RANGES) as Range[]).map(value => <button key={value} type="button" aria-pressed={range === value} onClick={() => choose(() => { setPicking(false); setRange(value); })}>{value}</button>)}</div>
      <div role="group" aria-label="Chart type">
        <button type="button" aria-pressed={!candles} aria-label="Line" title="Line" onClick={() => choose(() => setCandles(false))}><ChartLine size={15} /></button>
        <button type="button" aria-pressed={candles} aria-label="Candles" title="Candles" onClick={() => choose(() => setCandles(true))}><ChartCandlestick size={15} /></button>
      </div>
    </div>
  </section>;
}

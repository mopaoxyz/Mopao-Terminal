import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { X } from 'lucide-react';
import { chainMeta } from '../lib/chains';
import { candleQuery } from '../lib/candle-query';
import { usd, pct } from '../lib/format';
import { STOCK_CHAINS, fetchStockQuotes, stockRows, type Quote, type StockRow, type Venue } from '../lib/stocks';
import './stocks.css';

// A price this far from the deepest market means a thin pool or a share-multiplier difference.
const GAP_WARNING = 3;
// Movers are only highlighted when the market is deep enough for the move to mean something.
const HIGHLIGHT_LIQUIDITY = 250000;
// The usual logo source has the wrong mark for SpaceX, none for Circle and an outdated one for Trump Media.
const LOGO_ORDER: Record<string, ('parqet' | 'issuer' | 'fmp')[]> = { SPCX: ['fmp', 'parqet', 'issuer'], CRCL: ['fmp', 'parqet', 'issuer'], DJT: ['issuer', 'parqet', 'fmp'], NOK: ['parqet'], CAKE: ['parqet'] };

type Sort = 'liquidity' | 'gainers' | 'losers';
const SORTS: [Sort, string][] = [['liquidity', 'Deepest'], ['gainers', 'Gainers'], ['losers', 'Losers']];

const tone = (value: number | null) => (value == null ? 'is-flat' : value >= 0 ? 'is-up' : 'is-down');
const venuePath = (venue: Venue) => `/trade/spot/${venue.chain}/${encodeURIComponent(venue.address)}`;

export function StockLogo({ stock }: { stock: Pick<StockRow, 'ticker' | 'logo'> }) {
  // The last source comes after the issuer: it has white marks that vanish on a white tile and never error.
  const urls = {
    parqet: `https://assets.parqet.com/logos/symbol/${stock.ticker}?format=png&size=128`,
    issuer: stock.logo,
    fmp: `https://financialmodelingprep.com/image-stock/${stock.ticker}.png`,
  };
  const sources = (LOGO_ORDER[stock.ticker] ?? (['parqet', 'issuer', 'fmp'] as const)).map(name => urls[name]).filter(Boolean);
  const [index, setIndex] = useState(0);
  return <span className="stk-logo">{index < sources.length
    ? <img src={sources[index]} alt="" loading="lazy" onError={() => setIndex(index + 1)} />
    : stock.ticker.slice(0, 2)}</span>;
}

/** Last 24 hourly closes from the deepest market. */
function Spark({ stock }: { stock: StockRow }) {
  const venue = stock.venues[0];
  // With this many stocks, a chart is only requested once its row is on screen.
  const box = useRef<HTMLSpanElement>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = box.current;
    if (!element || seen) return;
    const observer = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) setSeen(true); }, { rootMargin: '120px' });
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen]);
  const { data } = useQuery({ ...candleQuery(venue.chain, venue.address, '1H'), enabled: seen, staleTime: 300000, refetchInterval: 300000, retry: 3, retryDelay: 4000 });
  const closes = (data ?? []).slice(-24).map(row => Number(row[4])).filter(value => Number.isFinite(value) && value > 0);
  if (closes.length < 2) return <span ref={box} className="stk-spark" />;
  const low = Math.min(...closes), span = Math.max(...closes) - low || 1;
  const points = closes.map((value, i) => `${(i / (closes.length - 1)) * 100},${30 - ((value - low) / span) * 26}`).join(' ');
  return <svg className={'stk-spark ' + tone(stock.change)} viewBox="0 0 100 32" preserveAspectRatio="none" aria-hidden="true">
    <polygon points={`0,32 ${points} 100,32`} />
    <polyline points={points} />
  </svg>;
}

function Change({ value }: { value: number | null }) {
  return <span className={'stk-change ' + tone(value)}>{value == null ? 'No 24h data' : pct(value)}</span>;
}

function Tile({ stock, onOpen }: { stock: StockRow; onOpen: () => void }) {
  return <button type="button" className="stk-tile" onClick={onOpen} aria-label={`${stock.name}, choose where to trade`}>
    <span className="stk-id"><StockLogo stock={stock} /><span>
      <strong>{stock.ticker}</strong>
      <small>{stock.name}</small>
    </span></span>
    <Spark stock={stock} />
    <span className="stk-figures"><strong>{usd(stock.price!)}</strong><Change value={stock.change} /></span>
  </button>;
}

/** Today's biggest moves as a running tape. The second copy only makes the loop seamless. */
function Tape({ movers, onOpen }: { movers: StockRow[]; onOpen: (ticker: string) => void }) {
  return <section className="stk-tape" aria-label="Hot stocks today">
    <h2>Hot</h2>
    <div className="stk-tape-window">
      <div className="stk-tape-track">
        {[false, true].map(copy => <div key={String(copy)} aria-hidden={copy || undefined}>
          {movers.map(row => <button key={row.ticker} type="button" tabIndex={copy ? -1 : undefined} onClick={() => onOpen(row.ticker)}>
            <StockLogo stock={row} /><strong>{row.ticker}</strong><Change value={row.change} />
          </button>)}
        </div>)}
      </div>
    </div>
  </section>;
}

function Sheet({ stock, onClose }: { stock: StockRow; onClose: () => void }) {
  const [picked, setPicked] = useState(0);
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    close.current?.focus();
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose(); };
    window.addEventListener('keydown', escape);
    return () => { window.removeEventListener('keydown', escape); before?.focus(); };
  }, []);
  const venue = stock.venues[picked] ?? stock.venues[0];

  return createPortal(<div className="stk-overlay" onClick={onClose}>
    <aside className="stk-sheet" role="dialog" aria-modal="true" aria-label={`Trade ${stock.name}`} onClick={event => event.stopPropagation()}>
      <header>
        <span className="stk-id"><StockLogo stock={stock} /><span><strong>{stock.name}</strong><small>{stock.ticker}</small></span></span>
        <button ref={close} type="button" className="stk-close" onClick={onClose} aria-label="Close"><X size={17} /></button>
      </header>
      <div className="stk-quote"><strong>{usd(venue.price)}</strong><Change value={venue.change} /></div>
      <Spark stock={stock} />
      <small className="stk-range">Last 24 hours</small>
      <div className="stk-markets">
        <div className="stk-markets-head" aria-hidden="true"><span>Market</span><span>Liquidity</span><span>Price</span></div>
        {stock.venues.map((item, index) => <button key={item.chain + item.address} type="button" aria-pressed={index === picked} onClick={() => setPicked(index)}>
          <img src={chainMeta(item.chain).logo} alt="" />
          <span className="stk-venue-name">
            <strong>{chainMeta(item.chain).short}</strong>
            <small>{item.symbol}, {item.issuer}</small>
          </span>
          <span className="stk-venue-liquidity">{usd(item.liquidity, { compact: true })}</span>
          <strong className="stk-venue-price">{usd(item.price)}</strong>
          {(item.thin || Math.abs(item.gap) >= GAP_WARNING) && <em>
            {item.thin ? 'Thin market, trade small. ' : ''}
            {Math.abs(item.gap) >= GAP_WARNING ? `Price is ${item.gap > 0 ? '+' : ''}${item.gap.toFixed(1)}% from the main market.` : ''}
          </em>}
        </button>)}
      </div>
      <div className="stk-action">
        <Link to={venuePath(venue)} className="stk-trade">Buy {stock.ticker} on {chainMeta(venue.chain).short}</Link>
        <p>Follows the share price. It does not make you a shareholder.</p>
      </div>
    </aside>
  </div>, document.querySelector('.mopao-app') ?? document.body);
}

/** Live quotes of every chain, shared by the list and the stock page. */
export function useStockQuotes() {
  const query = useQuery({ queryKey: ['stock-quotes'], staleTime: 30000, refetchInterval: 45000, retry: 2, queryFn: ({ signal }) => fetchStockQuotes(signal) });
  const quotes: Record<string, Quote> = query.data?.quotes ?? {};
  const chains = query.data?.chains ?? {};
  const failed = query.isError ? STOCK_CHAINS : STOCK_CHAINS.filter(chain => query.data && (chains[chain] ?? 'down') === 'down');
  return { quotes, loading: query.isLoading, failed, stale: Boolean(query.data?.stale) };
}

export function StocksBoard({ chains, search }: { chains: string[]; search: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const [sort, setSort] = useState<Sort>('liquidity');
  const [funds, setFunds] = useState(false);
  const { quotes, loading, failed, stale } = useStockQuotes();
  const needle = search.trim().toLowerCase();
  const listed = stockRows(quotes, chains).filter(row => row.venues.length);
  // A search looks everywhere; browsing keeps companies and funds apart.
  const group = listed.filter(row => Boolean(row.etf) === funds);
  const rows = (needle ? listed : group)
    .filter(row => !needle || `${row.ticker} ${row.name} ${row.venues.map(v => v.symbol).join(' ')}`.toLowerCase().includes(needle))
    .sort((a, b) => sort === 'liquidity' ? b.liquidity - a.liquidity
      : sort === 'gainers' ? (b.change ?? -Infinity) - (a.change ?? -Infinity)
      : (a.change ?? Infinity) - (b.change ?? Infinity));
  const movers = needle || loading ? [] : group
    .filter(row => row.change != null && row.liquidity >= HIGHLIGHT_LIQUIDITY)
    .sort((a, b) => Math.abs(b.change!) - Math.abs(a.change!))
    .slice(0, 12);
  const selected = listed.find(row => row.ticker === open);

  return <div className="stocks-board">
    <div className="stk-wrap">
      {movers.length > 0 && <Tape movers={movers} onOpen={setOpen} />}
      <section>
        <div className="stk-listhead">
          <div className="stk-sort" role="group" aria-label="What to show">{([[false, 'Stocks'], [true, 'ETFs']] as const).map(([value, label]) => <button key={label} type="button" aria-pressed={funds === value} onClick={() => setFunds(value)}>{label}</button>)}</div>
          <div className="stk-sort" role="group" aria-label="Sort stocks">{SORTS.map(([id, label]) => <button key={id} type="button" aria-pressed={sort === id} onClick={() => setSort(id)}>{label}</button>)}</div>
        </div>
        <div className="stk-grid">
          {rows.map(row => <Tile key={row.ticker} stock={row} onOpen={() => setOpen(row.ticker)} />)}
          {!rows.length && loading && Array.from({ length: 8 }, (_, i) => <div className="stk-skeleton" key={i} aria-hidden="true" />)}
        </div>
        {!rows.length && !loading && <p className="stk-empty">{failed.length === STOCK_CHAINS.length ? 'Stock prices are unavailable right now.' : 'No stock matches this search on the selected networks.'}</p>}
      </section>
      {stale && <p className="stk-note">Some prices are delayed: the live source did not answer, so the last known value is shown.</p>}
      {failed.length > 0 && failed.length < STOCK_CHAINS.length && <p className="stk-note">Prices for {failed.map(c => chainMeta(c).short).join(', ')} are unavailable right now.</p>}
    </div>
    {selected && <Sheet stock={selected} onClose={() => setOpen(null)} />}
  </div>;
}

import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowUpRight, Check, Copy } from 'lucide-react';
import { chainMeta, sameAddress } from '../lib/chains';
import { copyText } from '../lib/clipboard';
import { usd, pct } from '../lib/format';
import { usMarketSession } from '../lib/us-market';
import { stockRows, type Stock, type StockToken } from '../lib/stocks';
import { StockLogo, useStockQuotes } from './StocksBoard';
import { StockChart, useStockCandles, type Source } from './StockChart';
import { TerminalActivity, type MarketStats } from './TerminalData';
import './stock-trade.css';

type Props = { stock: Stock; token: StockToken; chain: string; address: string; data?: MarketStats; wallet?: string };

const figure = (value: unknown) => (value == null || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const money = (value: number | null, compact = false) => (value == null ? 'Unavailable' : usd(value, { compact }));

type News = { title: string; source: string; url: string; time: number };

const ago = (time: number) => {
  const minutes = Math.max(1, Math.round((Date.now() - time) / 60000));
  return minutes < 60 ? `${minutes}m ago` : minutes < 1440 ? `${Math.round(minutes / 60)}h ago` : `${Math.round(minutes / 1440)}d ago`;
};

function StockNews({ stock }: { stock: Stock }) {
  const query = useQuery({
    queryKey: ['stock-news', stock.ticker], staleTime: 600000, retry: 1,
    queryFn: async ({ signal }) => {
      const response = await fetch(`/api/markets/stock-news?ticker=${encodeURIComponent(stock.ticker)}`, { signal });
      if (!response.ok) throw new Error('News is unavailable right now.');
      return (await response.json()).items as News[];
    },
  });
  const [all, setAll] = useState(false);
  const items = query.data ?? [];
  return <section className="stx-card stx-news">
    <h2>News</h2>
    {query.isLoading ? <p>Loading news…</p>
      : query.isError ? <p>News is unavailable right now.</p>
      : !items.length ? <p>No recent headlines for {stock.name}.</p>
      : <ul>{(all ? items : items.slice(0, 3)).map(item => <li key={item.url}>
        <a href={item.url} target="_blank" rel="noopener noreferrer"><strong>{item.title}</strong><small>{item.source}, {ago(item.time)}</small></a>
      </li>)}</ul>}
    {items.length > 3 && <button type="button" className="stx-more" onClick={() => setAll(!all)}>{all ? 'Show less' : 'More news'}</button>}
  </section>;
}

/** Plain facts from the price history, no buy or sell calls. */
function Overview({ sources, ticker, price, liquidity, volume }: { sources: Source[]; ticker: string; price: number | null; liquidity: number | null; volume: number | null }) {
  // A few days more than a month, so the month-old close is inside it.
  const { bars: points, loading } = useStockCandles(sources, '4H', 33 * 86400000, { ticker, bar: '1D' });
  const last = points[points.length - 1];
  // A change is only shown when the history really reaches back that far.
  const since = (days: number) => {
    if (!last) return null;
    const start = [...points].reverse().find(p => p.time <= last.time - days * 86400000);
    return start && last.time - start.time < (days + 2) * 86400000 ? ((price ?? last.close) / start.close - 1) * 100 : null;
  };
  const month = last ? points.filter(p => p.time >= last.time - 30 * 86400000) : [];
  const covered = month.length > 1 ? Math.round((last.time - month[0].time) / 86400000) : 0;
  const low = Math.min(...month.map(p => p.close), price ?? Infinity), high = Math.max(...month.map(p => p.close), price ?? -Infinity);
  const at = price != null && covered >= 1 && high > low ? ((price - low) / (high - low)) * 100 : null;
  const change = (value: number | null) => <dd className={value == null ? '' : value < 0 ? 'is-down' : 'is-up'}>{value != null ? pct(value) : loading ? '…' : 'Unavailable'}</dd>;
  return <section className="stx-card">
    <h2>Overview</h2>
    <dl className="stx-facts">
      <div><dt>1 week</dt>{change(since(7))}</div>
      <div><dt>1 month</dt>{change(since(30))}</div>
      <div><dt>Liquidity</dt><dd>{money(liquidity, true)}</dd></div>
      <div><dt>24h volume</dt><dd>{money(volume, true)}</dd></div>
    </dl>
    {at != null && <div className="stx-range">
      <span>{covered >= 29 ? '30 day' : `${covered} day`} range</span>
      <div><i style={{ left: at + '%' }} /></div>
      <p><b>{usd(low)}</b><b>{usd(high)}</b></p>
    </div>}
  </section>;
}

function usePhone() {
  const [phone, setPhone] = useState(() => window.matchMedia('(max-width: 850px)').matches);
  useEffect(() => {
    const media = window.matchMedia('(max-width: 850px)');
    const sync = () => setPhone(media.matches);
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  return phone;
}

/** The stock page body: price, network to buy on, the numbers and news, then the fine print. */
export function StockMain({ stock, token, chain, address, data, wallet }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const [hover, setHover] = useState<{ time: string; price: number } | null>(null);
  const [copied, setCopied] = useState(false);
  const { quotes } = useStockQuotes();
  const row = stockRows(quotes, []).find(item => item.ticker === stock.ticker);
  const venues = row?.venues ?? [];
  const venue = venues.find(v => v.chain === chain && sameAddress(chain, v.address, address));
  const price = venue?.price ?? figure(data?.price);
  const change = venue?.change ?? figure(data?.priceChange24H);
  const liquidity = venue?.liquidity ?? figure(data?.liquidity);
  const volume = venue?.volume ?? figure(data?.volume24H);
  const session = usMarketSession();
  // This market first, then the deepest others as a stand-in for the chart.
  const sources = [{ chain, address }, ...venues.filter(item => item !== venue).slice(0, 2)];
  const phone = usePhone();
  const open = (next: StockToken) => navigate(`/trade/spot/${next.chain}/${encodeURIComponent(next.address)}`, { replace: true, state: location.state });

  const overview = <Overview sources={sources} ticker={stock.ticker} price={price} liquidity={liquidity} volume={volume} />;
  const about = <section className="stx-card">
      <h2>About this token</h2>
      <p>{token.symbol} follows the {stock.ticker} share price. It does not make you a shareholder, and it is not offered to US persons or some other regions.</p>
      <div className="stx-contract">
        <img src={chainMeta(chain).logo} alt="" />
        <span>{chainMeta(chain).name}</span>
        <button type="button" onClick={() => void copyText(address).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(() => setCopied(false))} aria-label="Copy contract address">
          <code>{address.slice(0, 6)}…{address.slice(-6)}</code>{copied ? <Check size={13} /> : <Copy size={13} />}
        </button>
        <a href={`${chainMeta(chain).explorer}/token/${address}`} target="_blank" rel="noopener noreferrer">Explorer<ArrowUpRight size={13} /></a>
      </div>
    </section>;

  return <>
  <div className="terminal-main stx">
    <header className="stx-hero">
      <Link to="/stocks" className="stx-back"><ArrowLeft size={15} />Stocks</Link>
      <div className="stx-name">
        <StockLogo key={stock.ticker} stock={stock} />
        <div>
          <h1>{stock.name}</h1>
          <p>{stock.ticker}<span>{stock.etf ? 'ETF' : 'Token'} by {token.issuer}</span>{session && <span className={'stx-session is-' + session.state}><i />{session.label}</span>}</p>
        </div>
      </div>
      <div className="stx-price">
        <strong>{money(hover?.price ?? price)}</strong>
        {hover ? <span>{hover.time}</span>
          : change != null && <span className={change < 0 ? 'is-down' : 'is-up'}>{pct(change)} <small>24h</small></span>}
      </div>
    </header>

    <StockChart key={chain + address} sources={sources} ticker={stock.ticker} onHover={setHover} />

    {venues.length > 0 && <section className="stx-card">
      <h2>Buy on</h2>
      <div className="stx-venues" role="group" aria-label="Network to buy on">{venues.map(item => <button key={item.chain + item.address} type="button" aria-pressed={item === venue} onClick={() => open(item)} title={`${item.symbol} by ${item.issuer}, ${usd(item.liquidity, { compact: true })} liquidity`}>
      <img src={chainMeta(item.chain).logo} alt="" />
      <span><strong>{chainMeta(item.chain).short}</strong><small>{item.issuer}</small></span>
      <b>{usd(item.price)}</b>
    </button>)}</div>
    </section>}
    {venue?.thin && <p className="stx-warning">Thin market. Trade small and check the price impact.</p>}
    {venue && Math.abs(venue.gap) >= 3 && <p className="stx-warning">Price here is {venue.gap > 0 ? '+' : ''}{venue.gap.toFixed(1)}% from the main market.</p>}

    {phone && overview}
    <StockNews key={stock.ticker} stock={stock} />

    {phone && about}

    <div className="stx-card stx-trades"><TerminalActivity chain={chain} address={address} wallet={wallet} tradesOnly /></div>
  </div>
  {!phone && <div className="stx stx-side">{overview}{about}</div>}
  </>;
}

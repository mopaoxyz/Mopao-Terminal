import { copyText } from "../lib/clipboard";
import { createPortal } from "react-dom";
import { useLanguage, translate as t } from "../lib/language";
import {useTradeFeedback, type TradeToastContext} from '../lib/trade-feedback';
import {explainSendFailure, friendlySolanaError} from '../lib/solana-preflight';
import { Flame as NavFlame, ChartCandlestick as NavSpot, MessageSquareText as NavAI, X } from "lucide-react";
import './spot-trade.css';
import { StockMain } from '../components/StockTrade';
import { findStock } from '../lib/stocks';
import { StockLogo } from '../components/StocksBoard';
import { SpotLimitPanel, SpotOpenOrders } from '../components/SpotLimitPanel';
import { isLimitChain } from '../lib/limit-orders';
import { SpotTradeHeader } from '../components/SpotTradeDetails';
import { refreshTradingPortfolio, usePortfolioSnapshot, type PortfolioPosition } from '../lib/portfolio-data';
import { useMopaoWallet } from '../lib/mopao-wallet';
import { PayFrom, paymentAssets, usePaymentBalance } from '../components/PayFrom';
import { TradeBalanceSlider } from '../components/TradeBalanceSlider';
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { MarketPool } from '../lib/market-explorer';
import { portfolioPublicClient } from '../lib/portfolio-chain';
import { isTradeChain, chainMeta, sameAddress } from '../lib/chains';
import { compactNumber, number } from '../components/TerminalData';
/** Right side of the Trenches header: your position in this token (signed-in, balance loaded) + share link. */
/** Header right side: share link only (position/PnL lives in the trade panel strip). */
function HeaderActions() {
    const [copied, setCopied] = useState(false);
    return <div className="terminal-header-actions">
        <button type="button" className="terminal-share" aria-label={copied ? "Link copied" : "Copy link to this token"} title={copied ? "Link copied" : "Copy link"} onClick={() => { void copyText(window.location.href).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1600); }).catch(()=>setCopied(false)); }}>{copied ? <Check size={14}/> : <Share2 size={14}/>}</button>
    </div>;
}
/** Your position in this token, like other terminals: Bought / Sold / Holding / PnL (OKX portfolio data).
 * Shown only when signed in and the token is in the wallet's trading history. */
function PositionStrip({ position, held, heldValue, symbol, signedIn }: { position?: PortfolioPosition; held?: string; heldValue: number | null; symbol: string; signedIn: boolean }) {
    if (!signedIn) return null;
    // Never traded here: Bought/Sold $0 are facts; Holding from the wallet balance; PnL $0 if nothing held, unknown if held via transfer.
    const p = position ?? { bought: 0, sold: 0, value: heldValue, pnl: heldValue ? null : 0, pnlPercent: null } as Pick<PortfolioPosition, 'bought' | 'sold' | 'value' | 'pnl' | 'pnlPercent'>;
    // Position USD like other terminals: 2 decimals ($0.05, $3.14), 2 significant digits below a cent ($0.0011),
    // compact from $1,000 ($1.2K), dust reads $0.
    const usd = (v: number | null) => { if (v === null) return '—'; const a = Math.abs(v); if (a < 1e-6) return '$0'; if (a < 1e-4) return number(a, true); if (a < .01) return '$' + Number(a.toPrecision(2)); if (a < 1000) return '$' + a.toFixed(2); return compactNumber(a, true); };
    const pnl = p.pnl, up = (pnl ?? 0) >= 0;
    return <div className="terminal-position-strip" title="Your position in this token (realized + unrealized PnL, OKX data; can lag a trade briefly)">
        <div><span>Bought</span><strong className="terminal-up">{usd(p.bought)}</strong></div>
        <div><span>Sold</span><strong className="terminal-down">{usd(p.sold)}</strong></div>
        <div><span>Holding</span><strong>{usd(p.value)}{held && <small>{held} {symbol}</small>}</strong></div>
        <div className={pnl === null ? '' : up ? 'is-up' : 'is-down'}><span>PnL</span><strong>{pnl === null ? '—' : (up ? '+' : '-') + usd(pnl)}{p.pnlPercent !== null && <small>{p.pnlPercent >= 0 ? '+' : ''}{p.pnlPercent.toFixed(1)}%</small>}</strong></div>
    </div>;
}
import { parseUnits, formatUnits, type Address, type Hex } from 'viem';
import { ChevronDown, ArrowLeft, Copy, ExternalLink, House, Wallet, Share2, Check } from 'lucide-react';
import { TokenCandles } from "../components/TradingChart";
import { TerminalPerformance, TerminalStats, TerminalActivity, useTerminalData, type MarketStats } from "../components/TerminalData";
import { seenToken } from "../components/TokenPreview";
import { TerminalSocials } from "../components/TerminalSocials";
import { useTradePreferences, TradePresets, AmountPresets, PresetEditor } from "../components/TradePreferences";
import { TokenSecurity } from "../components/TokenSecurity";
import { ExecutionControls } from "../components/ExecutionControls";
type Quote = {
    execution?: 'wallet' | 'jupiter';
    comparisonBasis?: string;
    compared?: {
        provider: string;
        estimatedReceive: string;
        estimatedGasUsd: number | null;
    }[];
    resolvedSlippage?: number;
    id: string;
    chain: string;
    provider: string;
    expiresAt: number;
    feePercent: number;
    providerFeePercent?: number;
    rate?: {
        amountOut: number | string;
        minAmountOut: number | string;
        priceImpact: number | null;
        platformFeeUI?: number;
    };
    routerResult?: {
        toTokenAmount: string;
        toToken?: {
            decimal: string;
            tokenSymbol: string;
        };
        priceImpactPercent?: string;
        tradeFee?: string;
    };
    transaction: string | {
        to: Address;
        from: Address;
        data: Hex;
        value: string;
        gas?: string;
    };
    approval?: {
        to: Address;
        data: Hex;
    };
    // Native launchpad routes: every approval the trade needs (token -> spender, Permit2 -> router), in order,
    // and a Mopao fee transfer sent only after the trade confirms (venues that can't take the fee in-transaction).
    approvals?: { to: Address; data: Hex; label?: string }[];
    feeTransfer?: { to: Address; value: string } | null;
};
// Fee for venues that can't take it inside the trade; sent after the trade confirmed (never when it reverted).
async function sendMopaoFee(wallet: { sendEvm: (tx: { to: Address; value?: bigint; data?: Hex; chainId?: number }, quiet?: boolean) => Promise<Hex> }, chain: string, fee: { to: Address; value: string }) {
    try { await wallet.sendEvm({ to: fee.to, value: BigInt(fee.value), data: '0x', chainId: Number(chain) }, true); }
    catch { /* the trade itself already landed; a failed fee transfer must not turn it into an error */ }
}
export default function TokenTrade({ mode = "trenches" }: {
    mode?: "trenches" | "spot";
}) {
    useLanguage();
    const isSpot = mode === "spot";
    const location = useLocation();
    const navigate = useNavigate();
    const phonePane = location.state?.mobileOrderOpen ? "order" : "chart";
    const phoneView = location.state?.mobileTradeView === "activity" ? "activity" : "chart";
    const setPhoneView = (view: "chart" | "activity") => {
        if (view === phoneView) return;
        navigate(
            { pathname: location.pathname, search: location.search, hash: location.hash },
            { replace: true, preventScrollReset: true, state: { ...location.state, mobileTradeView: view, mobileOrderOpen: view === "chart" && phonePane === "order" } },
        );
    };
    const [phoneOrderAction, setPhoneOrderAction] = useState<HTMLDivElement | null>(null);
    const [phoneViewport, setPhoneViewport] = useState(() => window.matchMedia("(max-width: 767px)").matches);
    useEffect(() => {
        const media = window.matchMedia("(max-width: 767px)");
        const sync = () => setPhoneViewport(media.matches);
        sync();
        media.addEventListener("change", sync);
        return () => media.removeEventListener("change", sync);
    }, []);
    const renderOrderAction = (action: ReactNode) =>
        phoneViewport && phoneOrderAction ? createPortal(action, phoneOrderAction) : action;
    // History state survives the wallet provider replacing the initial guest tree.
    function setPhonePane(pane: "chart" | "order", orderSide = side) {
        if (pane === phonePane) return;
        navigate(
            { pathname: location.pathname, search: location.search, hash: location.hash },
            { replace: true, preventScrollReset: true, state: { ...location.state, mobileOrderOpen: pane === "order", mobileOrderSide: orderSide, mobileTradeView: pane === "order" ? "chart" : phoneView } },
        );
    }
    const [orderType, setOrderType] = useState<'market' | 'limit'>('market');
    const portfolioClient = useQueryClient();
    const { chain = '', address = '' } = useParams();
    const isSol = chain === '501';
    // Tokenized stocks get their own page body; the order panel and its execution stay shared with Spot.
    const stock = isSpot ? findStock(chain, address) : null;
    // Switching a stock to another network changes the pay asset, so a typed amount must not carry over.
    useEffect(() => { setAmount(''); setPaymentSymbol(''); }, [chain, address]);
    const valid = isTradeChain(chain) && Boolean(address);
    // Limit orders: 1inch on EVM chains, Jupiter Trigger on Solana.
    const limitSupported = isLimitChain(chain);
    const mopaoWallet = useMopaoWallet();
    const publicClient = portfolioPublicClient(chain);
    const [side, setSide] = useState<'buy' | 'sell'>(() => phoneViewport && location.state?.mobileOrderSide === 'sell' ? 'sell' : 'buy');
    const [amount, setAmount] = useState('');
    // Mopao AI links here with ?usd=10: pre-fill a buy paid in a stablecoin. Nothing is sent until the user confirms in the panel.
    useEffect(() => {
        const usd = new URLSearchParams(location.search).get('usd');
        if (!usd || !/^\d{1,6}(\.\d{1,2})?$/.test(usd) || Number(usd) <= 0) return;
        const stable = paymentAssets(chain).find(a => ['USDC', 'USDT', 'USDG'].includes(a.symbol));
        if (!stable) return;
        setSide('buy');
        setPaymentSymbol(stable.symbol);
        setAmount(usd);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [chain, address]);
    const [slippage, setSlippage] = useState('1');
    const [quote, setQuote] = useState<Quote | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [hash, setHash] = useState('');
    const [status, setStatus] = useState('');
    const [now, setNow] = useState(Date.now());
    function openPhoneOrder(nextSide: 'buy' | 'sell') {
        if (busy) return;
        if (nextSide !== side) {
            setSide(nextSide);
            setAmount('');
        }
        setOrderType('market');
        setPhonePane('order', nextSide);
    }
    const metadata = useQuery({ queryKey: ['quote-asset', chain, address], enabled: valid, retry: 3, refetchInterval: q => q.state.data ? false : 8000, queryFn: async () => { const r = await fetch(`/api/trenches/quote?chain=${chain}&address=${encodeURIComponent(address)}`); if (!r.ok)
            throw Error('Token information unavailable'); return await r.json() as {
            symbol: string;
            name: string;
            logo: string;
            decimals: number;
        }; }, staleTime: 60000 });
    const orderWidth = isSpot ? 338 : 310;
    const prefs = useTradePreferences(chain);
    useEffect(() => { setSlippage(side === 'buy' ? prefs.profile.buySlippage : prefs.profile.sellSlippage); }, [prefs.profile, side]);
    const stats = useTerminalData<MarketStats>(chain, address, 'stats', valid);
    // Until the page's own stats arrive (or if they fail), the numbers of the Trenches card the user came from.
    // Spot pages: the Spot market list already knows this pool (logo, volume, liquidity, market cap), so the header
    // shows those at once and keeps them when a stats refresh comes back without them.
    const spotPool = useQuery({ queryKey: ['spot-pool', chain, address], enabled: valid && isSpot, staleTime: 60000, refetchInterval: 60000, retry: false,
        queryFn: async ({ signal }) => { const r = await fetch('/api/markets?' + new URLSearchParams({ chain, kind: 'all', page: '1', search: address }), { signal }); if (!r.ok) return null;
            const data = await r.json() as { pools?: MarketPool[] }; return data.pools?.find(p => p.base?.address?.toLowerCase() === address.toLowerCase()) ?? null; } });
    const pool = spotPool.data;
    const poolStats: MarketStats | undefined = pool ? Object.fromEntries(Object.entries({ price: pool.price, marketCap: pool.marketCap ?? pool.fdv, volume24H: pool.volume, liquidity: pool.liquidity, priceChange24H: pool.change24h })
        .filter(([, v]) => v != null && Number.isFinite(Number(v))).map(([k, v]) => [k, String(v)])) as MarketStats : undefined;
    const card = seenToken(chain, address);
    const cardStats: MarketStats | undefined = card && Number(card.market?.marketCapUsd) > 0 ? {marketCap: card.market?.marketCapUsd, holders: card.tags?.totalHolders, bondingPercent: card.bondingPercent} : undefined;
    const fetched = stats.data?.[0];
    const base = poolStats || cardStats ? {...poolStats, ...cardStats} as MarketStats : undefined;
    const merged = fetched ? {...base, ...Object.fromEntries(Object.entries(fetched).filter(([, v]) => v !== undefined && v !== null && v !== ''))} as MarketStats : base;
    // Header price / market cap follow the chart's newest candle (same trades the chart draws), so the header never sits
    // still while the chart moves. Candles are USD prices; market cap = close x supply. Only a recent candle (< 30 min).
    const candleClient = useQueryClient();
    const [chartLast, setChartLast] = useState<{t: number; close: number} | null>(null);
    useEffect(() => {
      setChartLast(null);
      const read = (data: unknown) => {
        const rows = Array.isArray(data) ? data as string[][] : [];
        const last = rows[rows.length - 1];
        const t = Number(last?.[0]), close = Number(last?.[4]);
        if (t > 0 && close > 0) setChartLast(prev => !prev || t > prev.t || (t === prev.t && close !== prev.close) ? {t, close} : prev);
      };
      for (const [key, data] of candleClient.getQueriesData({queryKey: ['token-candles', chain, address]})) if (key) read(data);
      return candleClient.getQueryCache().subscribe(e => {
        const k = e.query.queryKey;
        if (k[0] === 'token-candles' && k[1] === chain && k[2] === address) read(e.query.state.data);
      });
    }, [candleClient, chain, address]);
    // One price per token: the server reads every source (Jupiter, GeckoTerminal, DexScreener) and answers with the ones that agree,
    // the same number the Trenches cards show. Only when at least two sources agree; otherwise the chart's newest candle drives the header.
    const consensusPrice = useQuery({ queryKey: ['token-price', chain, address], enabled: valid && !isSpot, refetchInterval: 5000, staleTime: 3000, retry: false,
        queryFn: async ({ signal }) => { const r = await fetch('/api/trenches/price?' + new URLSearchParams({ chain, address }), { signal }); if (!r.ok) return null;
            return ((await r.json()) as { item: { price: number; marketCap: number | null; sources: string[] } | null }).item; } });
    const agreed = consensusPrice.data && consensusPrice.data.sources.length >= 2 && consensusPrice.data.price > 0 ? consensusPrice.data : null;
    const supplyNum = Number(merged?.circSupply);
    const market: MarketStats | undefined = agreed
      ? {...merged, price: String(agreed.price), ...(agreed.marketCap ? {marketCap: String(agreed.marketCap)} : {})}
      : chartLast && Date.now() - chartLast.t < 30 * 60_000
      ? {...merged, price: String(chartLast.close), ...(supplyNum > 0 ? {marketCap: String(chartLast.close * supplyNum)} : {})}
      : merged;
    const wallet = isSol ? mopaoWallet.solAddress : mopaoWallet.evmAddress;
    const token = metadata.data;
    // Header logo: the token's metadata image, else the Trenches card's image (DexScreener only has images of paid
    // profiles); a broken image falls back to the ticker letter.
    const [logoFailed, setLogoFailed] = useState('');
    const headerLogo = token?.logo && logoFailed !== token.logo ? token.logo : card?.logoUrl && logoFailed !== card.logoUrl ? card.logoUrl : '';
    // A failed token lookup must not rename the page: the Spot list and the Trenches card know the ticker too.
    const symbol = token?.symbol || spotPool.data?.base.symbol || (card as {symbol?: string} | undefined)?.symbol || 'Token';
    const [paymentSymbol, setPaymentSymbol] = useState('');
    const payment = paymentAssets(chain).find(a => a.symbol === paymentSymbol) || paymentAssets(chain)[0];
    const paymentBalance = usePaymentBalance(chain, wallet, payment);
    const balances = useQuery({ queryKey: ['trade-balances', chain, wallet, address], enabled: Boolean(wallet && token), queryFn: async () => { if (isSol) {
            const {Connection,PublicKey}=await import('@solana/web3.js');
            const {SOLANA_RPC_HTTP}=await import('../lib/solana-rpc');
            const rpc=new Connection(SOLANA_RPC_HTTP,'confirmed');
            const owner=new PublicKey(wallet!);
            const [native,tokens]=await Promise.all([rpc.getBalance(owner),rpc.getParsedTokenAccountsByOwner(owner,{mint:new PublicKey(address)})]);
            let raw=0n;let decimals=token!.decimals;
            for(const account of tokens.value){const value=account.account.data.parsed.info.tokenAmount;raw+=BigInt(value.amount);decimals=value.decimals;}
            return {nativeAmount:String(native),tokenAmount:String(raw),tokenDecimals:decimals,tokenAccounts:tokens.value.length};
        } if (!publicClient || !wallet || !token)
            throw Error('Balance unavailable'); const [nativeBalance, tokenBalance] = await Promise.all([publicClient.getBalance({ address: wallet as Address }), publicClient.readContract({ address: address as Address, abi: [{ type: 'function', name: 'balanceOf', stateMutability: 'view', inputs: [{ name: 'owner', type: 'address' }], outputs: [{ type: 'uint256' }] }] as const, functionName: 'balanceOf', args: [wallet as Address] })]); return { nativeAmount: nativeBalance.toString(), tokenAmount: tokenBalance.toString(), tokenDecimals: token.decimals }; }, refetchInterval: 10000, retry: 1 });
    // Position (OKX portfolio) drives the Bought/Sold/Holding/PnL strip; when it exists, the separate My Holdings box is redundant.
    const positionSnapshot = usePortfolioSnapshot(chain, wallet);
    const position = positionSnapshot.data?.positions?.find(x => sameAddress(chain, x.address, address));
    let heldLabel: string | undefined, heldValue: number | null = null;
    try { const raw = balances.data?.tokenAmount, dec = balances.data?.tokenDecimals ?? token?.decimals; if (raw !== undefined && dec !== undefined) { const amt = Number(formatUnits(BigInt(raw), dec)), px = Number(market?.price); if (amt > 0) heldLabel = compactNumber(amt); heldValue = amt === 0 ? 0 : Number.isFinite(px) && px > 0 ? amt * px : null; } } catch { heldLabel = undefined; }
    const inputDecimals = side === 'buy' ? payment.decimals : (balances.data?.tokenDecimals ?? token?.decimals ?? 0);
    const balanceRaw = side === 'buy' ? (payment.native && balances.data ? BigInt(balances.data.nativeAmount) : paymentBalance.data !== undefined ? BigInt(paymentBalance.data) : null) : (balances.data ? BigInt(balances.data.tokenAmount) : null);
    const balanceText = balanceRaw === null ? (wallet ? (balances.isLoading ? '…' : 'Unavailable') : '—') : Number(formatUnits(balanceRaw, inputDecimals)).toLocaleString('en-US', { maximumFractionDigits: 6 });
    let insufficient = false;
    try {
        insufficient = balanceRaw !== null && parseUnits(amount || '0', inputDecimals) > balanceRaw;
    }
    catch { }
    // Buying a Solana token not yet held creates a token account (~0.00204 SOL rent) plus fees; block it upfront instead of failing on-chain.
    const SOL_RENT_RESERVE = 2_100_000n;
    let rentShortfall: bigint | null = null;
    try {
        if (!insufficient && isSol && side === 'buy' && payment.native && balances.data && 'tokenAccounts' in balances.data && balances.data.tokenAccounts === 0 && Number(amount) > 0) {
            const need = parseUnits(amount, 9) + SOL_RENT_RESERVE, have = BigInt(balances.data.nativeAmount);
            if (need > have) rentShortfall = need - have;
        }
    }
    catch { }
    const rentLabel = rentShortfall !== null ? `Need ${Number(formatUnits(rentShortfall, 9)).toLocaleString('en-US', { maximumSignificantDigits: 2 })} more SOL for fees` : '';
    useEffect(() => { setQuote(null); setError(''); setHash(''); setStatus(''); }, [amount, slippage, side, address, chain, wallet, payment.address, prefs.profile.priority, prefs.profile.impact]);
    useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(timer); }, []);
    async function connect() { setError(''); try {
        await mopaoWallet.login();
    }
    catch (e) {
        setError(e instanceof Error ? e.message : 'Sign-in unavailable');
    } }
    const [toastSnap, setToastSnap] = useState<Omit<TradeToastContext, 'hash'>>();
    useTradeFeedback(status, error, toastSnap ? { ...toastSnap, hash } : { side, symbol, chain, logo: token?.logo, hash });
    // One quote path for both the background prefetch and a click (router choice + fallbacks per chain).
    async function fetchTradeQuote(): Promise<Quote> {
        if (!wallet || !token) throw Error('Quote unavailable');
        // Solana always uses the Spot router (Jupiter Ultra first, OKX fallback): it avoids the extra wSOL account rent of the plain OKX route.
        // Solana: Spot router first (Jupiter, one rent deposit). If no Spot route exists (e.g. bonding-curve tokens),
        // fall back automatically to the Trenches router (Solana Tracker / launchpad routes) so the order still fills.
        const rawAmount = parseUnits(amount, side === 'buy' ? payment.decimals : token.decimals).toString();
        const requestQuote = async (url: string, inputAmount: string) => {
            const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chain, from: side === 'buy' ? payment.address : address, to: side === 'buy' ? address : payment.address, amount: inputAmount, wallet, slippage, priorityFee: prefs.profile.priority, maxPriceImpact: prefs.profile.impact }) });
            const data = await r.json();
            if (!r.ok) throw Error(data.error || 'Quote unavailable');
            return data;
        };
        let body;
        if (isSpot) body = await requestQuote('/api/markets/trade-quote', rawAmount);
        else if (isSol) {
            try { body = await requestQuote('/api/markets/trade-quote', rawAmount); }
            catch (spotError) {
                try { body = await requestQuote('/api/trenches/trade-quote', amount); }
                catch (trenchError) { throw Error(trenchError instanceof Error ? trenchError.message : spotError instanceof Error ? spotError.message : 'Quote unavailable'); }
            }
        }
        else if (chain !== '56') {
            // Base / Ethereum / Robinhood: the Spot router (0x, OKX, KyberSwap) reaches V4/hook pools; launchpad curves fall back to the Trenches router.
            try { body = await requestQuote('/api/markets/trade-quote', rawAmount); }
            catch (spotError) {
                try { body = await requestQuote('/api/trenches/trade-quote', rawAmount); }
                catch (trenchError) { throw Error(trenchError instanceof Error ? trenchError.message : spotError instanceof Error ? spotError.message : 'Quote unavailable'); }
            }
        }
        else body = await requestQuote('/api/trenches/trade-quote', rawAmount);
        return body;
    }
    // Ready-to-send quote prepared while the user types, so a click only signs and sends (pump.fun-like one click).
    const prefetched = useRef<{ key: string; quote: Quote; at: number } | null>(null);
    const quoteKey = () => JSON.stringify([chain, address, wallet, side, payment.address, amount, slippage, prefs.profile.priority, prefs.profile.impact]);
    const [preview, setPreview] = useState<{ key: string; quote: Quote } | null>(null);
    useEffect(() => {
        prefetched.current = null;
        if (!wallet || !token || busy || !(Number(amount) > 0)) return;
        let cancelled = false; const key = quoteKey();
        const load = () => { void fetchTradeQuote().then(q => { if (!cancelled) { prefetched.current = { key, quote: q, at: Date.now() }; setPreview({ key, quote: q }); } }).catch(() => { /* the click path reports errors */ }); };
        const first = setTimeout(load, 350), again = setInterval(load, 8000);
        return () => { cancelled = true; clearTimeout(first); clearInterval(again); };
    }, [chain, address, wallet, side, payment.address, amount, slippage, prefs.profile.priority, prefs.profile.impact, token?.decimals, busy]); // eslint-disable-line react-hooks/exhaustive-deps
    async function review(approvalCompleted = false) { if (!wallet || !token)
        return; setBusy(true); setError(''); setHash(''); setStatus('Getting a fresh quote…'); setQuote(null); try {
        const ready = prefetched.current; prefetched.current = null;
        const fresh = !approvalCompleted && ready && ready.key === quoteKey() && Date.now() - ready.at < 10_000 && (Number((ready.quote as { expiresAt?: number }).expiresAt) || Infinity) > Date.now() + 3000;
        if (fresh) setStatus('Sending…');
        const body = fresh ? ready.quote : await fetchTradeQuote();
        await execute(body, approvalCompleted);
    }
    catch (e) {
        setStatus('');
        setError(e instanceof Error ? e.message : 'Quote unavailable');
    }
    finally {
        setBusy(false);
    } }
    async function execute(quoteToSend: Quote | null = quote, approvalCompleted = false) { if (!quoteToSend || !wallet)
        return; const quote = quoteToSend; setBusy(true); setError('');
        { const out = quote.rate ? Number(quote.rate.amountOut) : quote.routerResult?.toTokenAmount ? Number(formatUnits(BigInt(quote.routerResult.toTokenAmount), Number(quote.routerResult.toToken?.decimal ?? 0))) : NaN;
          const fmt = (n: number) => n >= 1e6 ? n.toLocaleString('en-US', { notation: 'compact', maximumFractionDigits: 2 }) : n.toLocaleString('en-US', { maximumFractionDigits: n < 1 ? 6 : 2 });
          const inSym = side === 'buy' ? payment.symbol : symbol, outSym = side === 'buy' ? symbol : payment.symbol;
          setToastSnap({ side, symbol, chain, logo: token?.logo, paid: amount ? `${fmt(Number(amount))} ${inSym}` : undefined, received: Number.isFinite(out) && out > 0 ? `${fmt(out)} ${outSym}` : undefined }); }
        try {
        if (Date.now() >= quote.expiresAt)
            throw Error('Quote expired. Try again.');
        setStatus('Submitting order…');
        if (isSol) {
            const { VersionedTransaction } = await import('@solana/web3.js');
            const bytes = Uint8Array.from(atob(quote.transaction as string), c => c.charCodeAt(0));
            const transaction = VersionedTransaction.deserialize(bytes);
            if (!transaction.message.staticAccountKeys.slice(0, transaction.message.header.numRequiredSignatures).some(key => key.toBase58() === wallet))
                throw Error('Transaction signer does not match your wallet.');
            if (Date.now() >= quote.expiresAt)
                throw Error('Quote expired. Try again.');
            let signature: string;
            if (quote.execution === 'jupiter') {
                const signed = await mopaoWallet.signSol(bytes, true);
                const signedTransaction = btoa(Array.from(signed, byte => String.fromCharCode(byte)).join(''));
                const response = await fetch('/api/markets/trade-execute', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: quote.id, signedTransaction }) });
                const result = await response.json();
                if (!response.ok)
                    throw Error(result.error || 'Swap execution unavailable');
                signature = result.signature;
            }
            else {
                // Sign separately: Privy's subscription confirmation can fail after broadcast.
                const signed=await mopaoWallet.signSol(bytes,true);
                const {Connection}=await import('@solana/web3.js');
                const {SOLANA_RPC_HTTP}=await import('../lib/solana-rpc');
                const sendRpc=new Connection(SOLANA_RPC_HTTP,'confirmed');
                signature=await sendRpc.sendRawTransaction(signed,{skipPreflight:false,maxRetries:2n}).catch(async (e: unknown)=>{throw new Error(await explainSendFailure(sendRpc,transaction,e));});
            }
            setHash(signature);
            refreshTradingPortfolio(portfolioClient, chain, wallet);
            const {Connection}=await import('@solana/web3.js');
            const {SOLANA_RPC_HTTP}=await import('../lib/solana-rpc');
            const rpc=new Connection(SOLANA_RPC_HTTP,'confirmed');
            let confirmed=false;
            for(let attempt=0;attempt<30;attempt++){
                const receipt=await rpc.getSignatureStatuses([signature]).then(result=>result.value[0]).catch(()=>null);
                if(receipt?.err)throw Error('Transaction reverted.');
                if(receipt?.confirmationStatus==='confirmed'||receipt?.confirmationStatus==='finalized'){confirmed=true;break;}
                if(attempt%2===0)void balances.refetch();
                await new Promise(resolve=>setTimeout(resolve,500));
            }
            if(confirmed){setAmount('');refreshTradingPortfolio(portfolioClient,chain,wallet);void balances.refetch();setStatus('Transaction confirmed.');}
            else setStatus('Transaction submitted; confirmation pending. Check the explorer before retrying.');
        }
        else {
            const approvals = quote.approvals?.length ? quote.approvals : quote.approval ? [quote.approval] : [];
            if (approvals.length) {
                if (approvalCompleted) throw Error('Allowance is not ready. Try again after confirmation.');
                for (const [i, step] of approvals.entries()) {
                    setStatus(approvals.length > 1 ? `Approving token (${i + 1}/${approvals.length})…` : 'Approving token…');
                    // chainId is required: without it the wallet defaults to BSC and the approval lands on the wrong chain.
                    const approvalHash = await mopaoWallet.sendEvm({ to: step.to, data: step.data, chainId: Number(chain) }, true);
                    const approved = await publicClient!.waitForTransactionReceipt({ hash: approvalHash, timeout: 120_000 });
                    if (approved.status !== 'success')
                        throw Error('Token approval reverted.');
                }
                setStatus('Token approved. Refreshing route…');
                await review(true);
                return;
            }
            const tx = quote.transaction as Exclude<Quote['transaction'], string>;
            if (tx.from.toLowerCase() !== wallet.toLowerCase())
                throw Error('Wallet changed. Try again.');
            const result = await mopaoWallet.sendEvm({ to: tx.to, data: tx.data, value: BigInt(tx.value || '0'), chainId: Number(chain) }, true);
            setHash(result);
            setQuote(null);
            setStatus('Waiting for confirmation…');
            const receipt = await publicClient!.waitForTransactionReceipt({ hash: result, timeout: 120_000 }).catch(() => null);
            if (!receipt) { setStatus('Transaction submitted; confirmation pending. Check the explorer before retrying.'); return; }
            if (receipt.status === 'success') {
                if (quote.feeTransfer) void sendMopaoFee(mopaoWallet, chain, quote.feeTransfer);
                setAmount('');
                refreshTradingPortfolio(portfolioClient, chain, wallet);
                void balances.refetch();
            }
            setStatus(receipt.status === 'success' ? 'Transaction confirmed.' : 'Transaction reverted.');
        }
        setQuote(null);
    }
    catch (e) {
        setStatus('');
        setError(e instanceof Error ? friendlySolanaError(e) : 'Transaction was not submitted');
    }
    finally {
        setBusy(false);
    } }
    if (!valid)
        return <p>Unsupported token address.</p>;
    const ready = preview && preview.key === quoteKey() ? preview.quote : null;
    const readyOut = Number(ready?.rate ? ready.rate.amountOut : ready?.routerResult?.toTokenAmount ? formatUnits(BigInt(ready.routerResult.toTokenAmount), Number(ready.routerResult.toToken?.decimal ?? 0)) : NaN);
    const output = quote?.rate ? String(quote.rate.amountOut) : quote?.routerResult?.toTokenAmount ? formatUnits(BigInt(quote.routerResult.toTokenAmount), Number(quote.routerResult.toToken?.decimal ?? 0)) : null;
    return <div data-phone-pane={phonePane} data-phone-view={phoneView} className={"trade-page terminal-workspace" + (isSpot ? " spot-workspace" : "") + (stock ? " stock-workspace" : "")} style={{ "--terminal-order-width": orderWidth + "px" } as CSSProperties}>{stock ? null : isSpot ? <SpotTradeHeader chain={chain} address={address} symbol={symbol} name={token?.name} logo={token?.logo || pool?.base.logo || card?.logoUrl || undefined} data={market}/> : (<div className="terminal-tokenbar"><Link to={isSpot ? "/spot" : "/trenches"} className="terminal-back" aria-label={isSpot ? "Back to Markets" : "Back to Trenches"}><ArrowLeft size={16}/></Link><div className="terminal-token-identity">{headerLogo ? <img src={headerLogo} alt="" onError={() => setLogoFailed(headerLogo)}/> : <span className="terminal-token-letter" aria-hidden="true">{(String(symbol || '?').replace(/^$/, '').match(/[p{L}p{N}]/u)?.[0] || '?').toUpperCase()}</span>}<div><div><strong>{symbol}</strong><span>{token?.name || 'Loading token…'}</span><button aria-label="Copy contract address" onClick={() => void copyText(address).catch(()=>{})}><Copy size={11}/></button></div><small><img src={chainMeta(chain).logo} alt=""/>{chainMeta(chain).name}<span>{address.slice(0, 5)}…{address.slice(-4)}</span></small></div></div><div className={isSpot ? "spot-token-context" : "terminal-token-context"}><TerminalSocials chain={chain} address={address}/></div><TerminalStats data={market}/><HeaderActions/></div>)}<div className="terminal-phone-panes"><div role="group" aria-label="Token data view"><button type="button" aria-pressed={phoneView==="chart"} onClick={()=>setPhoneView("chart")}>Chart</button><button type="button" aria-pressed={phoneView==="activity"} onClick={()=>setPhoneView("activity")}>Activity</button></div></div><div className="terminal-body">{stock ? <StockMain key={stock.stock.ticker} stock={stock.stock} token={stock.token} chain={chain} address={address} data={market} wallet={wallet}/> : <div className="terminal-main"><TokenCandles key={mode + chain + address} chain={chain} address={address} supply={market?.circSupply} spot={isSpot}/><TerminalActivity chain={chain} address={address} wallet={wallet}/></div>}<aside id="mobile-order-sheet" className="terminal-order" data-side={side} onKeyDown={event=>{if(event.key==="Escape")setPhonePane("chart");}}><div className="terminal-order-heading">{stock && <StockLogo key={stock.stock.ticker} stock={stock.stock}/>}<strong>{phoneViewport && orderType === "market" ? `${t(side === "buy" ? "Buy" : "Sell")} ${symbol}` : stock ? `${t(side === "buy" ? "Buy" : "Sell")} ${stock.stock.ticker}` : isSpot ? "Spot Order" : "Trade"}</strong>{!stock && (!isSpot || !limitSupported || orderType === 'market') && <TradePresets prefs={prefs} busy={busy}/>}<button className="terminal-sheet-close" type="button" aria-label="Close order panel" onClick={()=>setPhonePane("chart")}><X size={17}/></button></div><div className="terminal-sheet-scroll">{isSpot && limitSupported && <div className="spot-order-types" role="tablist" aria-label="Order Type">{(['market', 'limit'] as const).map(type => <button key={type} role="tab" disabled={busy} aria-selected={orderType === type} onClick={() => { setOrderType(type); setQuote(null); }}>{type === 'market' ? 'Market' : 'Limit'}</button>)}</div>}{isSpot && limitSupported && orderType === 'limit' ? (token ? <SpotLimitPanel key={chain + address} chain={chain} address={address} symbol={symbol} decimals={token.decimals} market={market} onBusy={setBusy} initialSide={phoneViewport ? side : undefined} renderAction={renderOrderAction}/> : <p className="terminal-empty">Loading Token…</p>) : <><div className="trade-sides terminal-market-sides">{(['buy', 'sell'] as const).map(value => <button disabled={busy} key={value} aria-pressed={side === value} onClick={() => { setSide(value); setAmount(""); }}>{value === 'buy' ? 'Buy' : 'Sell'}</button>)}</div><div className="trade-balance-row"><label htmlFor="trade-input-amount">{side === 'buy' ? 'Amount' : 'Sell amount · ' + symbol}</label><span>Balance <b>{balanceText}{balanceRaw !== null ? ' ' + (side === 'buy' ? payment.symbol : symbol) : ''}</b></span></div><div className="trade-amount"><input id="trade-input-amount" aria-label={side === 'buy' ? 'Buy amount' : 'Sell amount'} disabled={busy} inputMode="decimal" placeholder="0.00" value={amount} onChange={e => setAmount(e.target.value)}/><PayFrom side={side} chain={chain} wallet={wallet} value={payment} busy={busy} onChange={asset => { setPaymentSymbol(asset.symbol); if (side === 'buy')
        setAmount(''); setQuote(null); }}/></div><TradeBalanceSlider chain={chain} side={side} balance={balanceRaw} decimals={inputDecimals} amount={amount} onAmount={setAmount} busy={busy} buyPresets={Boolean(stock)}/>{!stock && side === 'buy' && <AmountPresets key={payment.address} asset={payment.symbol} chain={chain} prefs={prefs} busy={busy} onAmount={setAmount}/>}{!stock && side === 'sell' && <div className="trade-receive-row"><span>Receive {payment.symbol}</span><b>{quote ? (quote.rate?.amountOut ?? (quote.routerResult?.toTokenAmount ? formatUnits(BigInt(quote.routerResult.toTokenAmount), Number(quote.routerResult.toToken?.decimal ?? payment.decimals)) : '—')) : '—'}</b></div>}{stock && Number.isFinite(readyOut) && readyOut > 0 && <div className="trade-receive-row"><span>You get about</span><b>{readyOut.toLocaleString('en-US', { maximumSignificantDigits: 6 })} {side === 'buy' ? symbol : payment.symbol}</b></div>}{stock && Math.abs(Number(ready?.rate?.priceImpact ?? 0)) >= 3 && <p className="trade-impact">Price impact {Math.abs(Number(ready!.rate!.priceImpact)).toFixed(1)}%. You may get a much worse price than shown.</p>}{!isSpot && <div className="terminal-execution-tabs"><strong>Market</strong><span>Wallet execution</span></div>}<details className={isSpot ? "spot-order-settings" : "trench-order-settings"} open={!isSpot && !phoneViewport ? true : undefined}>
                    <summary>Order Settings <span>Slippage {slippage === "auto" ? "Auto" : slippage + "%"}</span><ChevronDown size={13} aria-hidden="true"/></summary>
                    <ExecutionControls prefs={prefs} side={side} sol={isSol} busy={busy} slippage={slippage} onSlippage={setSlippage}/>
                </details><PresetEditor prefs={prefs} sol={isSol} busy={busy}/>{quote && <div className="trade-review"><h3>Review Order</h3><div>Mopao fee <span>0.5%</span></div>{quote.providerFeePercent != null && <div>Provider fee <span>{quote.providerFeePercent}%</span></div>}<div>Estimated Receive <b>{output} {side === 'buy' ? symbol : payment.symbol}</b></div>{quote.rate?.minAmountOut != null && <div>Minimum Received <b>{quote.rate.minAmountOut} {side === 'buy' ? symbol : payment.symbol}</b></div>}<div>Price Impact <span>{quote.rate?.priceImpact != null ? String(quote.rate.priceImpact) + '%' : quote.routerResult?.priceImpactPercent != null ? String(quote.routerResult.priceImpactPercent) + '%' : 'Unavailable'}</span></div><div>Slippage Limit <span>{slippage === "auto" ? (quote.resolvedSlippage != null ? "Auto · " + quote.resolvedSlippage.toFixed(2) + "%" : "Auto · max 15%") : slippage + "%"}</span></div><div>Route <span>{quote.provider}</span></div>{isSpot && quote.compared && <div>{quote.comparisonBasis === 'net-after-estimated-gas' ? 'Compared after estimated gas' : 'Compared by quoted receive'}<span>{quote.compared.map(route => route.provider).join(' / ')}</span></div>}<div>Quote <span>{now < quote.expiresAt ? `${Math.ceil((quote.expiresAt - now) / 1000)}s remaining` : 'Expired - get a new quote'}</span></div><p>{quote.approval ? 'Token approval is required first. Approval does not execute the trade.' : 'Final output depends on execution and your slippage limit.'}</p><button disabled={busy || now >= quote.expiresAt} onClick={() => void execute()}>{busy ? 'Waiting...' : quote.approval ? 'Approve token' : 'Confirm in wallet'}</button></div>}{error && <p role="alert" className="trade-error">{error}</p>}{status && <p role="status" className="trade-status">{status}</p>}{hash && <a className="trade-hash" target="_blank" rel="noopener noreferrer" href={isSol ? `https://solscan.io/tx/${hash}` : `https://bscscan.com/tx/${hash}`}>View transaction <ExternalLink size={12}/></a>}{!wallet ? renderOrderAction(<button className="trade-primary" disabled={busy} onClick={() => void connect()}>{mopaoWallet.authenticated ? 'Preparing wallet…' : 'Sign In to Trade'}</button>) : <><div className="trade-wallet"><span><Wallet size={13} aria-hidden="true"/>Mopao wallet <b>{wallet.slice(0, 6)}…{wallet.slice(-4)}</b></span><Link to="/portfolio">+ {t("Deposit")}</Link></div>{renderOrderAction(<button className="trade-primary" disabled={busy || insufficient || rentShortfall !== null || !token || !Number.isFinite(Number(amount)) || Number(amount) <= 0} onClick={() => void review()}>{busy ? 'Preparing…' : insufficient ? 'Insufficient ' + (side === 'buy' ? payment.symbol : symbol) : rentLabel ? rentLabel : (side === 'buy' ? 'Buy ' : 'Sell ') + symbol}</button>)}</>}</>}<PositionStrip position={position} held={heldLabel} heldValue={heldValue} symbol={symbol} signedIn={Boolean(wallet)}/>{!stock && <TerminalPerformance data={market}/>}{isSpot ? <>{limitSupported && (!stock || orderType === 'limit') && <SpotOpenOrders key={chain + address} chain={chain} address={address} symbol={symbol} decimals={token?.decimals ?? 0} compact/>}</> : <TokenSecurity chain={chain} address={address} data={market}/>}</div><div className="terminal-sheet-action" ref={setPhoneOrderAction}/></aside></div><div className="terminal-phone-order-dock" role="group" aria-label="Order side">{(["buy", "sell"] as const).map(value => <button key={value} type="button" data-side={value} aria-controls="mobile-order-sheet" disabled={busy} onClick={() => openPhoneOrder(value)}>{t(value === "buy" ? "Buy" : "Sell")}</button>)}</div><nav className="terminal-bottom-nav" aria-label="Terminal navigation"><span className="terminal-bottom-status"><i /> Live</span><div className="terminal-bottom-links"><Link aria-label="Home" to="/"><House size={13}/><span>{t("Home")}</span></Link><Link aria-label="Trenches" aria-current={!isSpot ? "page" : undefined} to="/trenches"><NavFlame size={13} strokeWidth={1.75}/><span>{t("Trenches")}</span></Link><Link aria-label={stock ? "Stocks" : "Markets"} aria-current={isSpot ? "page" : undefined} to={stock ? "/stocks" : "/spot"}><NavSpot size={13} strokeWidth={1.75}/><span>{stock ? "Stocks" : t("Spot")}</span></Link><Link aria-label="Portfolio" to="/portfolio"><Wallet size={13}/><span>{t("Portfolio")}</span></Link><Link aria-label="Mopao AI" to="/analyst"><NavAI size={13} strokeWidth={1.75}/><span>{t("Mopao AI")}</span></Link></div><div className="terminal-bottom-wallet"><img src={isSol ? '/networks/solana.png' : '/networks/bsc.svg'} alt=""/><span>{isSol ? 'Solana' : 'BSC'}</span><button disabled={busy} onClick={() => void connect()}>{wallet ? wallet.slice(0, 5) + '…' + wallet.slice(-4) : 'Sign in'}</button></div></nav></div>;
}
import '../styles/trade-order-polish.css';
import '../styles/spot-ui-polish.css';
import '../styles/terminal-header-polish.css';

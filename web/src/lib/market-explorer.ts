import {marketTokenKey} from '../../../shared/market-assets.mjs';
export type MarketPool = {
  riskStatus?: 'clear' | 'blocked' | 'unknown';
  activity?: Partial<Record<'m5' | 'h1', {volume: number | null; buys: number | null; sells: number | null; change: number | null}>>;
  id: string; chain: string; address: string; name: string; dex: string;
  base: {address: string; name: string | null; symbol: string | null; logo: string | null; coinId?: string | null; isHoneypot?: boolean};
  quote: {address: string; name: string | null; symbol: string | null; logo: string | null; coinId?: string | null; isHoneypot?: boolean};
  price: number | null; change24h: number | null; change6h: number | null;
  marketCap: number | null; fdv: number | null; volume: number | null; liquidity: number | null; createdAt: string | null; listed: boolean; discoveredAt?: number; observedAt?: number; marketCapAsOf?: number; assetAliases?: string[];
};
export type MarketPage = {chain: string; page: number; pools: MarketPool[]; hasMore: boolean; asOf: number; stale: boolean; riskPending?: number};
export type MarketView = 'all' | 'hot' | 'new' | 'listed' | 'gainers' | 'losers' | 'saved';
export type MarketSort = 'price' | 'change24h' | 'change6h' | 'marketCap' | 'volume' | 'liquidity' | 'fdv' | 'discoveredAt';
export type PairFilter = 'all' | 'native' | 'stable' | 'other';
const native = new Set(['56:0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c', '501:So11111111111111111111111111111111111111112', '1:0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2', '8453:0x4200000000000000000000000000000000000006', '4663:0x0bd7d308f8e1639fab988df18a8011f41eacad73', '99901:0xba876237b0f021a6c6d852d6c26e107997cc5e81']);
const stable = new Set([
  '56:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', '56:0x55d398326f99059ff775485246999027b3197955', '56:0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d',
  '1:0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '1:0xdac17f958d2ee523a2206206994597c13d831ec7', '8453:0x833589fcd6edb6e08f4c7c32d4f71b54bda02913', '4663:0x5fc5360d0400a0fd4f2af552add042d716f1d168', '99901:0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65',
  '501:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', '501:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', '501:USD1ttGY1N17NEEHLmELoaybftRBUSErhqYiQzvEmuB',
]);
export {marketTokenKey, primaryMarketPools} from '../../../shared/market-assets.mjs';
export function quoteCategory(pool: MarketPool): PairFilter {
  const key = pool.chain + ':' + (pool.chain === '501' ? pool.quote.address : pool.quote.address.toLowerCase());
  return native.has(key) ? 'native' : stable.has(key) ? 'stable' : 'other';
}
/** Spot curation (like other terminals): tradeable assets with a real market, not cash-like or brand-new tokens.
 *  Stablecoins / wrapped natives / wrapped BTC are excluded (buying them with ETH/SOL/BNB is just a conversion);
 *  no liquidity/market-cap/age floor (the user wants the full catalog; ~1.9K assets).
 *  Mopao Listed assets always show. Confirmed sell-traps are already removed server-side. */
const CASH_LIKE = new Set(['USDC','USDT','USDG','PYUSD','DAI','USDE','USD1','FDUSD','TUSD','USDS','BUSD','USDB','RLUSD','FRAX','LUSD','GHO','CRVUSD','USDBC','USDC.E','USDT0','EURC','WETH','WBNB','WSOL','CBBTC','WBTC','BTCB','TBTC','LBTC','SOLVBTC','WSTETH','CBETH','RETH','WEETH','STETH']);
const WRAPPED_NATIVE = new Set(['56:0xbb4cdb9cbd36b01bd1cbaebf2de08d9173bc095c','501:So11111111111111111111111111111111111111112','1:0xc02aaa39b223fe8d0a0e5c4f27ead9083c756cc2','8453:0x4200000000000000000000000000000000000006','4663:0x0bd7d308f8e1639fab988df18a8011f41eacad73','99901:0xba876237b0f021a6c6d852d6c26e107997cc5e81']);
export function spotEligible(pool: MarketPool) {
  if (pool.listed) return true;
  const symbol = String(pool.base.symbol || '').toUpperCase().trim();
  const key = pool.chain + ':' + (pool.chain === '501' ? pool.base.address : pool.base.address.toLowerCase());
  if (CASH_LIKE.has(symbol) || WRAPPED_NATIVE.has(key) || stable.has(key)) return false;
  // Drained / rugged pools (liquidity of a few dollars, price ~0, -100%) are not tradeable: keep them off Spot.
  if (pool.liquidity != null && Number.isFinite(pool.liquidity) && pool.liquidity < MIN_SPOT_LIQUIDITY_USD) return false;
  return true;
}
/** Below this pool liquidity a Spot listing is hidden (a $1 Quick Buy would move the price, or the pool is drained). */
export const MIN_SPOT_LIQUIDITY_USD = 1_000;
export function filterMarketPools(pools: MarketPool[], options: {view: MarketView; saved: string[]; pair: PairFilter; minLiquidity: number; minVolume: number; minCap: number; now?: number}) {
  const now = options.now ?? Date.now();
  return pools.filter(pool => {
    // Mandatory eligibility: user filters cannot enable unknown, zero or invalid caps.
    if (pool.marketCap == null || !Number.isFinite(pool.marketCap) || pool.marketCap <= 0) return false;
    if (!spotEligible(pool)) return false;
    if (options.pair !== 'all' && quoteCategory(pool) !== options.pair) return false;
    if (options.minLiquidity > 0 && (pool.liquidity == null || pool.liquidity < options.minLiquidity)) return false;
    if (options.minVolume > 0 && (pool.volume == null || pool.volume < options.minVolume)) return false;
    // Unknown market cap is never silently replaced by FDV.
    if (options.minCap > 0 && (pool.marketCap == null || pool.marketCap < options.minCap)) return false;
    if (options.view === 'listed' && !pool.listed) return false;
    if (options.view === 'saved' && !options.saved.includes(pool.id) && !options.saved.includes(marketTokenKey(pool))) return false;
    if (options.view === 'gainers' && (pool.change24h == null || pool.change24h <= 0)) return false;
    if (options.view === 'losers' && (pool.change24h == null || pool.change24h >= 0)) return false;
    if (options.view === 'new') {
      const created = pool.discoveredAt ?? NaN;
      if (!Number.isFinite(created) || now - created < 0 || now - created > 86400000) return false;
    }
    return true;
  });
}
export function sortMarketPools(pools: MarketPool[], column: MarketSort, direction: 1 | -1) {
  return [...pools].sort((a, b) => {
    const value = (pool: MarketPool) => {const raw = pool[column];return raw == null || !Number.isFinite(raw) || (column === 'discoveredAt' && raw <= 0) ? null : raw;};
    const av = value(a), bv = value(b);
    if (av == null && bv == null) return a.id.localeCompare(b.id);
    if (av == null) return 1;
    if (bv == null) return -1;
    return (av - bv) * direction || a.id.localeCompare(b.id);
  });
}

export function hotMarkets(pools: MarketPool[], period: 'm5' | 'h1', now = Date.now()) {
  // Movers for scalpers: enough activity to be real, loose enough to stay lively (~40 assets on a quiet day).
  const minimumVolume = period === 'm5' ? 3000 : 120000;
  const minimumTransactions = period === 'm5' ? 20 : 600;
  return pools.filter(pool => {
    const a = pool.activity?.[period];
    // Confirmed sell-traps are excluded; pending screening is allowed, as in All Markets.
    return pool.riskStatus !== 'blocked' && !pool.base.isHoneypot && !!a &&
      a.volume != null && a.volume >= minimumVolume && a.buys != null && a.buys > 0 &&
      a.sells != null && a.sells > 0 && a.buys + a.sells >= minimumTransactions &&
      // Movers only (scalper view): a flat price is not "hot" even with big volume.
      a.change != null && Math.abs(a.change) >= 1 && pool.observedAt != null &&
      now - pool.observedAt >= 0 && now - pool.observedAt < 900000;
  }).sort((a, b) => {
    const score = (p: MarketPool) => {
      const x = p.activity![period]!;
      const baseline = (p.volume ?? 0) / (period === 'm5' ? 288 : 24);
      const acceleration = baseline > 0 ? Math.min(x.volume! / baseline, 10) : 1;
      // Price move (either direction, capped) and a volume surge vs the daily average lead; size alone can't win.
      const move = 1 + Math.min(Math.abs(x.change ?? 0), 50) / 5;
      return Math.log1p(x.buys! + x.sells!) * Math.log1p(x.volume!) * Math.sqrt(acceleration) * move;
    };
    return score(b) - score(a) || a.id.localeCompare(b.id);
  });
}

export function marketViewSort(view: MarketView): {column: MarketSort; direction: 1 | -1} {
  return {column:view==='new'?'discoveredAt':view==='gainers'||view==='losers'?'change24h':'volume',direction:view==='losers'?1:-1};
}

/** Readable source (DEX / launchpad) for a pool's dex id: "pancakeswap-v3-bsc" -> "PancakeSwap V3", "pumpswap" -> "PumpSwap". */
const DEX_NAMES: [RegExp, string][] = [
  [/^pump-?fun/, 'Pump.fun'], [/^pumpswap/, 'PumpSwap'], [/^pancakeswap-infinity/, 'PancakeSwap Infinity'], [/^pancakeswap/, 'PancakeSwap'],
  [/^uniswap/, 'Uniswap'], [/^aero/, 'Aerodrome'], [/^raydium-clmm/, 'Raydium CLMM'], [/^raydium/, 'Raydium'], [/^meteora/, 'Meteora'],
  [/^orca/, 'Orca'], [/^flap/, 'Flap'], [/^pons/, 'Pons'], [/^bankr/, 'Bankr'], [/^four-?meme/, 'Four.meme'], [/^curve/, 'Curve'],
  [/^sushiswap/, 'SushiSwap'], [/^shibaswap/, 'ShibaSwap'], [/^fluid/, 'Fluid'], [/^clanker/, 'Clanker'], [/^zora/, 'Zora'],
];
/** DefiLlama protocol icon for a pool's DEX family (same icon host the Home page already uses). */
const DEX_ICONS: Record<string, string> = { 'Pump.fun': 'pump.fun', PumpSwap: 'pumpswap', PancakeSwap: 'pancakeswap', 'PancakeSwap Infinity': 'pancakeswap', Uniswap: 'uniswap', Aerodrome: 'aerodrome', Raydium: 'raydium', 'Raydium CLMM': 'raydium', Meteora: 'meteora', Orca: 'orca', Flap: 'flap-sh', Pons: 'pons', Bankr: 'bankr', 'Four.meme': 'four.meme', Curve: 'curve', SushiSwap: 'sushiswap', ShibaSwap: 'shibaswap', Fluid: 'fluid', Clanker: 'clanker', Zora: 'zora' };
const LOCAL_DEX_ICONS: Record<string, string> = { Uniswap: '/dex/uniswap.png' };
export function dexIcon(dex: string | null | undefined): string | null {
  const name = dexLabel(dex)?.replace(/ V\d$/, '');
  const slug = name ? DEX_ICONS[name] : undefined;
  // Local logos (provided by the user) win over DefiLlama icons that render poorly at badge size.
  if (name && LOCAL_DEX_ICONS[name]) return LOCAL_DEX_ICONS[name];
  return slug ? `https://icons.llamao.fi/icons/protocols/${slug}?w=48&h=48` : null;
}
export function dexLabel(dex: string | null | undefined): string | null {
  const id = String(dex || '').toLowerCase().trim().replace(/\s+/g, '-').replace(/-(bsc|base|ethereum|eth|robinhood|solana)$/, '').replace(/-dex$/, '');
  if (!id || /^0x[0-9a-f]{6,}/.test(id)) return null;
  const version = id.match(/(?:^|-)v(\d)(?:-|$)/)?.[1];
  const known = DEX_NAMES.find(([re]) => re.test(id))?.[1];
  const name = known ?? id.split('-').filter(w => !/^v\d$/.test(w)).map(w => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
  return version && !/Infinity|CLMM/.test(name) ? `${name} V${version}` : name;
}


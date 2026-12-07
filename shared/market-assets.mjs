import {isEvm, EVM_CHAINS, EVM_NATIVE} from './chains.mjs';
// Explicit contract aliases only. Matching tickers never establish asset identity.
// USDC/USDT native Solana addresses: Circle/Tether issuer documentation.
// BSC pegged contracts: PancakeSwap default token list; SOL pegged contract is
// the exact Binance-Peg representation returned by the market provider.
const canonicalAssets = new Map([
 ['501:So11111111111111111111111111111111111111112', {id:'solana',preferred:true}],
 ['56:0x570a5d26f7765ecb712c0924e4de545b89fd43df', {id:'solana',preferred:false}],
 ['501:EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', {id:'usd-coin',preferred:true}],
 ['56:0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', {id:'usd-coin',preferred:false}],
 ['501:Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB', {id:'tether',preferred:true}],
 ['56:0x55d398326f99059ff775485246999027b3197955', {id:'tether',preferred:false}],
]);
const stockTickers = new Set(['AAPL','AMZN','AMD','COIN','GOOG','GOOGL','HOOD','META','MSFT','MSTR','NFLX','NVDA','PLTR','TSLA','SPCX','SKHY','TTWO','QQQ','SPY','B13','FXI','VOO','IVV','DIA','TLT','IEF','GLD','SLV']);
export function isStockToken(token) {
 if(!token)return false;
 if(token.isTokenizedStock===true)return true;
 const id=String(token.coinId||''),name=String(token.name||''),symbol=String(token.symbol||'').toUpperCase();
 if(/(?:tokenized[-_ ](?:stock|equity|etf)|(?:^|-)xstocks?(?:-|$)|(?:^|-)bstocks?(?:-|$)|backpack-securities|ondo-tokenized)/i.test(id))return true;
 if(/\b(?:xstocks?|bstocks?|backpack securities|common stock|tokeni[sz]ed (?:stock|equity|etf)|robinhood token)\b|\bETF\b.*\bOndo\b/i.test(name))return true;
 return stockTickers.has(symbol)||(symbol.endsWith('ON')&&stockTickers.has(symbol.slice(0,-2)))||((symbol.endsWith('X')||symbol.endsWith('B'))&&stockTickers.has(symbol.slice(0,-1)));
}
// Token identity is independent of which DEX pool currently has the most activity.
export function marketContractKey(pool) {
  let address = isEvm(pool.chain) ? pool.base.address.toLowerCase() : pool.base.address;
  if (isEvm(pool.chain) && address === EVM_NATIVE) address = EVM_CHAINS[pool.chain].wrapped;
  if (pool.chain === '501' && address === '11111111111111111111111111111111') address = 'So11111111111111111111111111111111111111112';
  return pool.chain + ':' + address;
}
export function marketTokenKey(pool) {
 const contract = marketContractKey(pool), canonical = canonicalAssets.get(contract);
 const providerId = typeof pool.base.coinId === 'string' && /^[a-z0-9-]+$/.test(pool.base.coinId) ? pool.base.coinId : null;
 return canonical ? 'asset:' + canonical.id : providerId ? 'asset:' + providerId : contract;
}
export function primaryMarketPools(pools) {
  const grouped = new Map();
  const identities=new Map(pools.filter(p=>p.base.coinId).map(p=>[marketContractKey(p),p.base.coinId]));
  const blocked=new Set(pools.filter(p=>p.base.isHoneypot===true).map(marketContractKey));
  for (let pool of pools) {
    if(blocked.has(marketContractKey(pool)))continue;
    if(!pool.base.coinId&&identities.has(marketContractKey(pool)))pool={...pool,base:{...pool.base,coinId:identities.get(marketContractKey(pool))}};
    if (isStockToken(pool.base) || isStockToken(pool.quote)) continue;
    if (!(pool.marketCap != null && Number.isFinite(pool.marketCap) && pool.marketCap > 0)) continue;
    const key = marketTokenKey(pool);
    grouped.set(key, [...(grouped.get(key) || []), pool]);
  }
  return [...grouped.values()].map(group => {
    const preferred = pool => canonicalAssets.get(marketContractKey(pool))?.preferred ? 1 : 0;
    const ranked = [...group].sort((a,b) => preferred(b) - preferred(a) || (b.volume ?? -1) - (a.volume ?? -1) || (b.liquidity ?? -1) - (a.liquidity ?? -1) || a.id.localeCompare(b.id));
    const dates = group.map(p => p.discoveredAt).filter(v => v != null && Number.isFinite(v));
    const assetAliases = [...new Set(group.flatMap(p => [p.id, marketContractKey(p), ...(p.assetAliases || [])]))];
    return {...ranked[0], assetAliases, listed: group.some(p => p.listed), ...(dates.length ? {discoveredAt: Math.min(...dates)} : {})};
  });
}

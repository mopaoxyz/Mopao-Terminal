import { dataServiceFetch } from "./data-service.js";

/**
 * The deepest market for a token, from a chain of free sources: DexScreener, then Mopao's own data
 * service, then GeckoTerminal. DexScreener often refuses requests from cloud hosts, so it cannot be the only one.
 * Every source is mapped to the DexScreener pair shape.
 */
type Json = Record<string, any>;

const IDS: Record<string, string> = { solana: "501", bsc: "56", base: "8453", ethereum: "1", robinhood: "4663" };
const GECKO: Record<string, string> = { solana: "solana", bsc: "bsc", base: "base", eth: "ethereum", robinhood: "robinhood" };

const sameAddress = (address: string, value: unknown) => address.startsWith("0x") ? String(value).toLowerCase() === address.toLowerCase() : value === address;
const deepest = (pairs: Json[]): Json | null => [...pairs].sort((a, b) => Number(b.liquidity?.usd || 0) - Number(a.liquidity?.usd || 0))[0] ?? null;
const chainsFor = (address: string) => Object.keys(IDS).filter((key) => (key === "solana") !== address.startsWith("0x"));

const getJson = async (url: string): Promise<Json | null> => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(9000), headers: { accept: "application/json" } });
    return response.ok ? await response.json() as Json : null;
  } catch { return null; }
};

async function fromDexScreener(address: string) {
  const data = await getJson(`https://api.dexscreener.com/latest/dex/tokens/${address}`);
  return deepest(((data?.pairs ?? []) as Json[]).filter((row) => IDS[row.chainId] && sameAddress(address, row.baseToken?.address)));
}

export function pairFromMarket(chainId: string, pool: Json): Json {
  return {
    chainId,
    baseToken: { address: pool.base?.address, symbol: pool.base?.symbol, name: pool.base?.name },
    priceUsd: pool.price,
    marketCap: pool.marketCap ?? pool.fdv,
    liquidity: { usd: pool.liquidity },
    volume: { h24: pool.volume },
    priceChange: { h1: pool.activity?.h1?.change, h24: pool.change24h },
    txns: pool.activity?.h24 ? { h24: pool.activity.h24 } : undefined,
    pairCreatedAt: pool.createdAt ? Date.parse(pool.createdAt) : undefined,
  };
}

async function fromMopao(address: string) {
  const found = await Promise.all(chainsFor(address).map(async (key) => {
    try {
      const response = await dataServiceFetch(`/api/markets?chain=${IDS[key]}&kind=all&page=1&search=${address}`, 3104, 9000);
      if (!response.ok) return [];
      const data = await response.json() as Json;
      return ((data.pools ?? []) as Json[]).filter((pool) => sameAddress(address, pool.base?.address)).map((pool) => pairFromMarket(key, pool));
    } catch { return []; }
  }));
  return deepest(found.flat());
}

export function pairFromGecko(pool: Json, token: Json | undefined): Json | null {
  const [network, ...rest] = String(pool.relationships?.base_token?.data?.id ?? "").split("_");
  const chainId = GECKO[network];
  if (!chainId) return null;
  const a = pool.attributes ?? {};
  return {
    chainId,
    baseToken: { address: rest.join("_"), symbol: token?.attributes?.symbol, name: token?.attributes?.name },
    priceUsd: a.base_token_price_usd,
    marketCap: a.market_cap_usd ?? a.fdv_usd,
    liquidity: { usd: Number(a.reserve_in_usd) },
    volume: { h24: Number(a.volume_usd?.h24) },
    priceChange: { h1: Number(a.price_change_percentage?.h1), h24: Number(a.price_change_percentage?.h24) },
    txns: a.transactions?.h24 ? { h24: a.transactions.h24 } : undefined,
    pairCreatedAt: a.pool_created_at ? Date.parse(a.pool_created_at) : undefined,
  };
}

async function fromGecko(address: string) {
  const data = await getJson(`https://api.geckoterminal.com/api/v2/search/pools?query=${address}&include=base_token`);
  const tokens = new Map(((data?.included ?? []) as Json[]).map((token) => [token.id, token]));
  return deepest(((data?.data ?? []) as Json[])
    .map((pool) => pairFromGecko(pool, tokens.get(pool.relationships?.base_token?.data?.id)))
    .filter((pair): pair is Json => !!pair && sameAddress(address, pair.baseToken.address)));
}

export async function findPair(address: string): Promise<Json | null> {
  return await fromDexScreener(address) ?? await fromMopao(address) ?? await fromGecko(address);
}

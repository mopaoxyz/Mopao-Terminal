type AssetPool = {chain: string; id: string; base: {address: string; coinId?: string | null; isHoneypot?: boolean}; marketCap: number | null; volume: number | null; liquidity: number | null; listed: boolean; discoveredAt?: number; assetAliases?: string[]};
export function marketContractKey(pool: Pick<AssetPool, 'chain' | 'base'>): string;
export function marketTokenKey(pool: Pick<AssetPool, 'chain' | 'base'>): string;
export function primaryMarketPools<T extends AssetPool>(pools: T[]): (T & {assetAliases: string[]})[];

export function isStockToken(token?: {coinId?: string | null; name?: string | null; symbol?: string | null; isTokenizedStock?: boolean}): boolean;

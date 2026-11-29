import {TRADE_CHAINS} from '../shared/chains.mjs';
const LLAMA_SLUGS = {'56': 'bsc', '501': 'solana', '8453': 'base', '1': 'ethereum', '4663': 'robinhood', '99901': 'elysium'};
import {hourlyMarketData} from './home-hourly.mjs';
const cache = new Map();
const pending = new Map();
const number = value => typeof value === 'number' && Number.isFinite(value) ? value : null;

export function normalizeHomeNetwork(data, chain, now = Date.now()) {
  if (!Array.isArray(data.protocols) || number(data.total24h) === null) throw Error('Invalid DEX overview');
  const protocols = data.protocols.filter(p => ['Dexs', 'Launchpad'].includes(p.category) && !p.doublecounted && [p.total24h,p.total7d,p.total30d].some(v=>number(v)!==null&&v>0)).map(p => ({
    id: p.slug || p.name, name: p.name, logo: /^https:\/\/icons\.llamao\.fi\//.test(p.logo || '') ? p.logo : null,
    volume: number(p.total24h), change: number(p.change_1d), volumes: {1:number(p.total24h),7:number(p.total7d),30:number(p.total30d)}, changes: {1:number(p.change_1d),7:number(p.change_7dover7d),30:number(p.change_30dover30d)}, launchpad: p.category === 'Launchpad',
    // Keep separately reported versions separate; parent totals are not added again.
  })).sort((a, b) => (b.volume||0) - (a.volume||0));
  return {chain, volume: data.total24h, previousVolume: number(data.total48hto24h), change: number(data.change_1d),
    volume7d: number(data.total7d), protocols,
    history: (data.totalDataChart || []).filter(p => Array.isArray(p) && number(p[0]) !== null && number(p[1]) !== null && p[0] * 1000 <= now)
      .sort((a, b) => a[0] - b[0]).slice(-62).map(([time, volume]) => ({time: time * 1000, volume})),
    asOf: now, stale: false};
}

async function network(chain) {
  const previous = cache.get(chain);
  if (previous && Date.now() - previous.asOf < 180000) return previous;
  if (pending.has(chain)) return pending.get(chain);
  const task = (async () => {
    try {
      const response = await fetch(`https://api.llama.fi/overview/dexs/${LLAMA_SLUGS[chain]}?excludeTotalDataChartBreakdown=true`, {signal: AbortSignal.timeout(12000)});
      if (!response.ok) throw Error('DEX overview unavailable');
      const result = normalizeHomeNetwork(await response.json(), chain);
      cache.set(chain, result);
      return result;
    } catch {
      return previous && Date.now() - previous.asOf < 86400000 ? {...previous, stale: true} : {chain, volume: null, previousVolume: null, change: null, volume7d: null, history: [], protocols: [], asOf: null, stale: true};
    }
  })().finally(() => pending.delete(chain));
  pending.set(chain, task);
  return task;
}

export async function homeMarketData() {
  const [networks,hourly]=await Promise.all([Promise.all(TRADE_CHAINS.map(network)),hourlyMarketData()]);
  return {networks,hourly,source:'DefiLlama',sourceUrl:'https://defillama.com/dexs'};
}

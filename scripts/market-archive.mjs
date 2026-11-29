import {existsSync, mkdirSync, readFileSync, writeFileSync, renameSync} from 'node:fs';
import {isTradeChain} from '../shared/chains.mjs';
import {dirname} from 'node:path';

// New admissions only (existing records are kept): liquidity >= $20K since 2026-11-12 (was $5K), MC >= $25K, 24h volume >= $1K.
// Mopao Listed tokens are the exception: no size floor.
const eligible = p => p.listed === true || Number.isFinite(p.marketCap) && p.marketCap >= 25000 && Number.isFinite(p.liquidity) && p.liquidity >= 20000 && Number.isFinite(p.volume) && p.volume >= 1000;
const valid = p => p && isTradeChain(p.chain) && typeof p.id === 'string' && typeof p.address === 'string' && p.base?.address;

// Retained-market lifecycle, isolated by chain.
export function createMarketArchive(file, seedFile) {
  let records = new Map();
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'));
    records = new Map((parsed.records || []).filter(r => valid(r.pool)).map(r => [r.pool.id, r]));
  } catch (error) {
   if (error.code === 'ENOENT') { /* first run */ }
   // A write cut off by a power loss leaves the file zero-filled / truncated: set it aside and start empty instead of crashing.
   else if (error instanceof SyntaxError) { try { renameSync(file, `${file}.corrupt-${Date.now()}`); } catch { /* keep going */ } console.warn('[market-archive] unreadable archive set aside:', error.message); }
   else throw error;
  }
  const save = () => {
    mkdirSync(dirname(file), {recursive: true});
    const temp = file + '.tmp';
    writeFileSync(temp, JSON.stringify({version: 1, records: [...records.values()]}), 'utf8');
    renameSync(temp, file);
  };
  // One-time restore of records lost with an old container. Existing records win; the marker stops a
  // later restart from bringing back markets that were delisted since.
  if (seedFile && !existsSync(file + '.seeded')) {
    try {
      let added = 0;
      for (const r of JSON.parse(readFileSync(seedFile, 'utf8')).records || [])
        if (valid(r.pool) && !records.has(r.pool.id)) { records.set(r.pool.id, r); added++; }
      save();
      writeFileSync(file + '.seeded', String(added));
      console.log('[market-archive] restored ' + added + ' markets from seed');
    } catch (error) { if (error.code !== 'ENOENT') console.warn('[market-archive] seed not applied:', error.message); }
  }
  return {
    list(chain) {return [...records.values()].filter(r => r.pool.chain === chain).map(r => ({...r.pool, discoveredAt: r.discoveredAt, observedAt: r.observedAt}));},
    remember(pools, now = Date.now()) {
      let changed = false;
      for (const pool of pools) {
        if (!valid(pool)) continue;
        const old = records.get(pool.id);
        // Replayed disk-cache observations are not new confirmations.
        if (old && now <= old.observedAt) continue;
        // Null, missing pools and HTTP errors are not evidence of delisting.
        // Confirm zero liquidity or a 90% collapse after 60 seconds before delisting.
        const baseline = old?.pendingDrop?.baseline ?? old?.pool.liquidity;
        const severe = old && pool.liquidity != null && (pool.liquidity === 0 || (baseline > 0 && pool.liquidity <= baseline * .1 && (old.pendingDrop || now - old.observedAt <= 3600000)));
        if (severe && old.pendingDrop && now - old.pendingDrop.firstSeenAt >= 60000 && pool.liquidity <= old.pendingDrop.liquidity * 1.25) {
          records.delete(pool.id); changed = true; continue;
        }
        if (!old && !eligible(pool)) continue;
        const snapshot = {...pool};
        if(old)for(const side of ['base','quote'])snapshot[side]={...old.pool[side],...pool[side],coinId:pool[side]?.coinId??old.pool[side]?.coinId??null};
        // Retain the last verified values, and mark their timestamp explicitly.
        for (const key of ['marketCap', 'liquidity', 'volume', 'price', 'fdv', 'change24h', 'change6h']) {
          if (snapshot[key] == null || !Number.isFinite(snapshot[key])) snapshot[key] = old?.pool[key] ?? null;
        }
        const capAvailable = Number.isFinite(pool.marketCap) && pool.marketCap > 0;
        if (!capAvailable && old) snapshot.marketCap = old.pool.marketCap;
        snapshot.marketCapAsOf = capAvailable ? now : old?.pool.marketCapAsOf;
        records.set(pool.id, {pool: snapshot, discoveredAt: old?.discoveredAt ?? now, observedAt: now,
          ...(severe ? {pendingDrop: old.pendingDrop ?? {firstSeenAt: now, liquidity: pool.liquidity, baseline}} : pool.liquidity == null && old?.pendingDrop ? {pendingDrop:old.pendingDrop} : {})});
        changed = true;
      }
      if (changed) save();
    },
  };
}

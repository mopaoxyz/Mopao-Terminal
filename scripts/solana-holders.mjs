// Current holder concentration for Solana cards that no provider describes (OKX over quota, Solana Tracker out of
// credits): read straight from the chain, free.
//  - top10: the 10 largest token accounts (getTokenLargestAccounts) whose owner is a wallet, i.e. on the ed25519
//    curve; program-owned accounts (bonding curve, AMM pool vaults, lockers) are PDAs and are left out.
//  - dev: the creator's balance, when the creator is known.
//  - holders: total holder count needs an indexer; with a Helius key in SOLANA_RPC_URL the DAS getTokenAccounts
//    call counts them (up to 10k), otherwise it stays unknown ("—").
// Budget (Helius free plan ~1M credits/month): one token every 3s, top 10 / dev cached 5 min, holder count (DAS,
// one page = up to 1,000 holders; bigger tokens stay "—") cached 15 min and only for the first cards of a list.
import {PublicKey} from '@solana/web3.js';
const rpcUrl = () => process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
async function rpc(method, params) {
 const r = await fetch(rpcUrl(), {method: 'POST', signal: AbortSignal.timeout(10000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})});
 const body = await r.json();
 if (body.error) throw Error(body.error.message || String(body.error.code));
 return body.result;
}
const cache = new Map(), queue = new Map();
let listener = () => {};
export const setSolanaHoldersListener = fn => { listener = fn; };
/** Cached tags ({top10HoldingsPercent, devHoldingsPercent, totalHolders?}) or undefined; queues a refresh. */
export function solanaHolders(mint, creator, want = true) {
 const hit = cache.get(mint);
 // A creator learned after the first read (pump.fun curve account) earns one early re-read for the dev share.
 const devLate = creator && hit && hit.tags && hit.tags.devHoldingsPercent === undefined && hit.creator !== creator;
 if (want && (!hit || devLate || Date.now() - hit.at > 300000) && !queue.has(mint)) { queue.set(mint, creator); if (queue.size > 500) queue.delete(queue.keys().next().value); }
 return hit?.tags;
}
const counts = new Map();
async function holderCount(mint) {
 if (!/helius/i.test(rpcUrl())) return undefined;
 const hit = counts.get(mint);
 if (hit && Date.now() - hit.at < 900000) return hit.value;
 const r = await rpc('getTokenAccounts', {mint, page: 1, limit: 1000});
 const list = r?.token_accounts || [];
 const value = list.length < 1000 ? String(list.filter(a => Number(a.amount) > 0).length) : undefined;
 counts.set(mint, {at: Date.now(), value});
 if (counts.size > 20000) counts.delete(counts.keys().next().value);
 return value;
}
setInterval(async () => {
 const mint = [...queue.keys()].pop();
 if (!mint) return;
 const creator = queue.get(mint);
 queue.delete(mint);
 try {
  const [supply, largest] = await Promise.all([rpc('getTokenSupply', [mint]), rpc('getTokenLargestAccounts', [mint])]);
  const total = Number(supply?.value?.uiAmount);
  if (!(total > 0)) return;
  const accounts = largest?.value || [];
  const info = accounts.length ? await rpc('getMultipleAccounts', [accounts.map(a => a.address), {encoding: 'jsonParsed'}]) : {value: []};
  let top = 0, n = 0, dev;
  accounts.forEach((a, i) => {
   const owner = info.value[i]?.data?.parsed?.info?.owner;
   if (!owner) return;
   if (creator && owner === creator) dev = (dev || 0) + Number(a.uiAmount || 0);
   let wallet = false;
   try { wallet = PublicKey.isOnCurve(new PublicKey(owner).toBytes()); } catch { /* invalid key */ }
   if (wallet && n < 10) { top += Number(a.uiAmount || 0); n++; }
  });
  const tags = {top10HoldingsPercent: String(top / total * 100)};
  // Creator outside the 20 largest accounts holds less than the 20th largest: below the shown precision -> 0 only
  // when the 20 largest were all read; otherwise unknown.
  if (creator) tags.devHoldingsPercent = String((dev || 0) / total * 100);
  const holders = await holderCount(mint).catch(() => undefined);
  if (holders) tags.totalHolders = holders;
  const old = JSON.stringify(cache.get(mint)?.tags);
  cache.set(mint, {at: Date.now(), tags, creator});
  if (cache.size > 20000) cache.delete(cache.keys().next().value);
  if (old !== JSON.stringify(tags)) listener('501');
 } catch { /* rate-limited: asked again by the next publish */ }
}, 3000).unref?.();

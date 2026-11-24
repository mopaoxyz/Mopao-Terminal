import {isEvm} from '../shared/chains.mjs';
import { createHmac } from 'node:crypto';
const cache=new Map(),pending=new Map();
async function page(chain,address,bar,after){
 const params=new URLSearchParams({chainIndex:chain,tokenContractAddress:isEvm(chain)?address.toLowerCase():address,bar,limit:'299'});if(after)params.set('after',String(after));
 const path='/api/v6/dex/market/'+(after?'historical-candles':'candles')+'?'+params;const timestamp=new Date().toISOString();
 const r=await fetch('https://web3.okx.com'+path,{signal:AbortSignal.timeout(10000),headers:{'OK-ACCESS-KEY':process.env.OKX_API_KEY,'OK-ACCESS-PASSPHRASE':process.env.OKX_API_PASSPHRASE,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-SIGN':createHmac('sha256',process.env.OKX_SECRET_KEY).update(timestamp+'GET'+path).digest('base64')}});const b=await r.json();if(!r.ok||b.code!=='0'||!Array.isArray(b.data))throw Error('Candle provider unavailable');return b.data;
}
export function groupCandles(rows,seconds){const result=[];for(const c of rows){const t=Math.floor(Number(c[0])/(seconds*1000))*seconds*1000;const last=result.at(-1);if(last&&Number(last[0])===t){last[2]=String(Math.max(Number(last[2]),Number(c[2])));last[3]=String(Math.min(Number(last[3]),Number(c[3])));last[4]=c[4];last[5]=String(Number(last[5]||0)+Number(c[5]||0));last[6]=String(Number(last[6]||0)+Number(c[6]||0));last[7]=c[7];}else result.push([String(t),...c.slice(1)]);}return result;}
const histories = new Map();

function mergeRows(previous, incoming) {
 const byTime = new Map(previous.map(row => [row[0], row]));
 incoming.forEach(row => byTime.set(row[0], row));
 return [...byTime.values()].sort((a,b) => Number(a[0]) - Number(b[0])).slice(-3600);
}

function warmHistory(key, chain, address, base, latest) {
 if (!latest.length || histories.size || cache.get(key)?.expanded) return;
 const task = (async () => {
  let cursor = Math.min(...latest.map(row => Number(row[0])));
  for (let i=0; i<9; i++) {
   await new Promise(resolve => setTimeout(resolve,750));
   const older = await page(chain,address,base,cursor);
   const next = Math.min(...older.map(row => Number(row[0])));
   if (!older.length || next >= cursor) break;
   const current = cache.get(key);
   cache.set(key, {...current, rows:mergeRows(older,current.rows)});
   cursor = next;
   if (older.length < 299) break;
  }
  cache.get(key).expanded = true;
 })().catch(() => {
  // Keep recent candles usable if the provider refuses historical requests.
  cache.get(key).expanded = true;
 }).finally(() => histories.delete(key));
 histories.set(key,task);
}

export function recentSecondCandles(chain,address,seconds) {
 const key = chain + ':' + (isEvm(chain) ? address.toLowerCase() : address) + ':1s';
 const entry = cache.get(key);
 if (!entry?.rows.length || Date.now() - entry.time > 60000) return null;
 return groupCandles(entry.rows,seconds);
}

export async function candleFeed(chain,address,bar) {
 const seconds = ['15s','30s'].includes(bar) ? parseInt(bar) : 0;
 const base = seconds ? '1s' : bar;
 const key = chain + ':' + (isEvm(chain) ? address.toLowerCase() : address) + ':' + base;
 const old = cache.get(key);
 const ttl = base === '1s' ? 800 : 5000;
 let entry = old;
 if (!old || Date.now() - old.time >= ttl) {
  if (!pending.has(key)) {
   const task = page(chain,address,base).then(latest => {
    const current = cache.get(key);
    const updated = {time:Date.now(), rows:mergeRows(current?.rows || [],latest), expanded:current?.expanded || false};
    cache.set(key,updated);
    return updated;
   }).catch(error => {
    if (old?.rows.length) return old;
    throw error;
   }).finally(() => pending.delete(key));
   pending.set(key,task);
  }
  entry = await pending.get(key);
 }
 if (seconds) warmHistory(key,chain,address,base,entry.rows);
 return seconds ? groupCandles(entry.rows,seconds) : entry.rows;
}

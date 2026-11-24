import {isTradeChain,validAddress,dexscreenerNetwork} from '../shared/chains.mjs';
const cache=new Map();
const knownLinks=new Map();

export function pairSocialLinks(pair) {
 const links = Array.isArray(pair?.info?.socials) ? pair.info.socials : [];
 return {
  website: pair?.info?.websites?.[0]?.url,
  x: links?.find(link => link?.type === 'twitter' || link.type === 'x')?.url,
  telegram: links?.find(link => link.type === 'telegram')?.url,
 };
}

const tokenKey = (chain,address) => chain + ':' + (chain === '501' ? address : address.toLowerCase());
export const cachedTokenLinks = (chain,address) => knownLinks.get(tokenKey(chain,address));
export function rememberTokenLinks(chain,address,links) {
 const key = tokenKey(chain,address), previous = knownLinks.get(key) || {};
 const next = {...previous};
 for (const field of ['website','x','telegram']) {
  const value = links?.[field];
  if (!next[field] && typeof value === 'string' && /^https?:\/\//i.test(value.trim())) next[field] = value.trim();
 }
 if (JSON.stringify(next) === JSON.stringify(previous)) return false;
 knownLinks.set(key,next);
 if (knownLinks.size > 20000) knownLinks.delete(knownLinks.keys().next().value);
 return true;
}
export async function tokenSocials(chain,address){
 if(!isTradeChain(chain)||!validAddress(chain,address))throw Error('Invalid token');
 const key=chain+address;const old=cache.get(key);if(old&&Date.now()-old.time<120000)return old.data;
 const r=await fetch(`https://api.dexscreener.com/token-pairs/v1/${dexscreenerNetwork(chain)}/${encodeURIComponent(address)}`,{signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('Social metadata unavailable');const pairs=await r.json();if(!Array.isArray(pairs))throw Error('Social metadata unavailable');
 const pair=pairs.filter(p=>p.baseToken?.address?.toLowerCase()===address.toLowerCase()).sort((a,b)=>(b.liquidity?.usd||0)-(a.liquidity?.usd||0))[0];
 let dexPaid;try{const o=await fetch(`https://api.dexscreener.com/orders/v1/${dexscreenerNetwork(chain)}/${encodeURIComponent(address)}`,{signal:AbortSignal.timeout(6000)});if(o.ok){const b=await o.json();const orders=Array.isArray(b)?b:b.orders;if(Array.isArray(orders))dexPaid=orders.some(x=>x.type==="tokenProfile"&&x.status==="approved");}}catch{}
 const data={dexPaid,...pairSocialLinks(pair)};rememberTokenLinks(chain,address,data);cache.set(key,{time:Date.now(),data});return data;
}

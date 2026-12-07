import { getRobinhoodPoolArchive } from "./robinhood-pool-archive.js";
import { stockPreview } from "./stocks-preview.js";
import { formatUnits } from "viem";
import { config } from "../config.js";

const CHAIN_ID = 4663;
const CACHE_MS = 15_000;
const TOKEN_CACHE_MS = 30_000;
const EXPLORER_API = "https://robinhoodchain.blockscout.com/api/v2";
const cache = new Map<string, { value: NativeBalance; expiresAt: number }>();
const pending = new Map<string, Promise<NativeBalance>>();
const tokenCache = new Map<string, { value: WalletTokenBalances; expiresAt: number }>();
const tokenPending = new Map<string, Promise<WalletTokenBalances>>();

export interface NativeBalance {
  address: string;
  chainId: typeof CHAIN_ID;
  token: "ETH";
  balanceWei: string;
  updatedAt: string;
  rpcSource: "configured" | "public";
  stale?: boolean;
}

export interface WalletTokenBalance {
  address: string;
  name: string;
  symbol: string;
  decimals: number;
  balance: string;
  priceUsd: number | null;
  valueUsd: number | null;
  iconUrl: string | null;
  kind?: "token" | "stock";
  marketUrl?: string;
}

export interface WalletTokenBalances {
  address: string;
  chainId: typeof CHAIN_ID;
  tokens: WalletTokenBalance[];
  updatedAt: string;
  source: "Robinhood Chain Explorer" | "Mopao Terminal · Robinhood RPC";
  partial?: boolean;
  checkedTokens?: number;
  stale?: boolean;
}

function formatTokenAmount(raw: string, decimals: number): string {
  const value = BigInt(raw);
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, "0").slice(0, Math.min(decimals, 8)).replace(/0+$/, "");
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : null;
}

function asText(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function amount(value: unknown): number | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

interface CatalogToken {address:string;name:string;symbol:string;iconUrl:string|null;priceUsd:number|null;kind?:"token"|"stock";marketUrl?:string}
const STOCK_CATALOG:CatalogToken[]=[
 {address:"0xd0601ce157db5bdc3162bbac2a2c8af5320d9eec",symbol:"NVDA",name:"NVIDIA",iconUrl:"/stock-logos/nvidia.svg",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=NVDA"},
 {address:"0xaf3d76f1834a1d425780943c99ea8a608f8a93f9",symbol:"AAPL",name:"Apple",iconUrl:"/stock-logos/apple.svg",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=AAPL"},
 {address:"0xe93237c50d904957cf27e7b1133b510c669c2e74",symbol:"MSFT",name:"Microsoft",iconUrl:"/stock-logos/microsoft.svg",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=MSFT"},
 {address:"0x12f190a9f9d7d37a250758b26824b97ce941bf54",symbol:"AMZN",name:"Amazon",iconUrl:"/stock-logos/amazon.svg",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=AMZN"},
 {address:"0x322f0929c4625ed5bad873c95208d54e1c003b2d",symbol:"TSLA",name:"Tesla",iconUrl:"/stock-logos/tesla.svg",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=TSLA"},
 {address:"0x2e0847e8910a9732eb3fb1bb4b70a580adad4fe3",symbol:"GOOGL",name:"Google",iconUrl:"/stock-logos/google-brand.png",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=GOOGL"},
 {address:"0xc0d6457c16cc70d6790dd43521c899c87ce02f35",symbol:"META",name:"Meta",iconUrl:"/stock-logos/meta.svg",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=META"},
 {address:"0x86923f96303d656e4aa86d9d42d1e57ad2023fdc",symbol:"AMD",name:"AMD",iconUrl:"/stock-logos/amd.svg",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=AMD"},
 {address:"0xe0444ef8bf4ed74f74fd73686e2ddf4c1c5591e8",symbol:"NFLX",name:"Netflix",iconUrl:"/stock-logos/nflx.svg",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=NFLX"},
 {address:"0x6330d8c3178a418788df01a47479c0ce7ccf450b",symbol:"COIN",name:"Coinbase",iconUrl:"/stock-logos/coinbase-brand.ico",priceUsd:null,kind:"stock",marketUrl:"/stock?asset=COIN"},
];
async function catalog():Promise<CatalogToken[]> {
 const entries=new Map<string,CatalogToken>();
 for(const p of getRobinhoodPoolArchive().sort((a,b)=>(a.liquidityUsd??0)-(b.liquidityUsd??0)))for(const [token,base]of [[p.baseToken,true],[p.quoteToken,false]] as const){
  if(!/^0x[0-9a-f]{40}$/i.test(token.address))continue;
  const key=token.address.toLowerCase(),old=entries.get(key);
  entries.set(key,{address:key,name:token.name??token.symbol??"Token",symbol:token.symbol??"TOKEN",iconUrl:token.imageUrl??old?.iconUrl??null,priceUsd:base&&p.priceUsd!=null&&p.priceUsd>0?p.priceUsd:old?.priceUsd??null,kind:"token",marketUrl:base?`/robinhood/pool/${p.address}`:old?.marketUrl});
 }
 // The future BSC catalog is populated from live pools; no legacy chain or
 // project token is inserted as a default holding.
 // Always scan the verified Stock contracts even if the quote service is unavailable.
 let stocks:any[]=[];try{stocks=(await stockPreview() as {stocks:any[]}).stocks;}catch{ /* Missing quotes do not imply missing holdings. */ }
 for(const token of STOCK_CATALOG){const q=stocks.find(s=>s.address.toLowerCase()===token.address);entries.set(token.address,{...token,priceUsd:q?.bid!=null&&q?.ask!=null?(q.bid+q.ask)/2:null});}
 return [...entries.values()];
}
async function rpcBatch(calls:Array<{to:string;data:string}>):Promise<Array<string|null>> {
 const results:Array<string|null>=Array(calls.length).fill(null);let next=0;
 async function worker(){while(next<calls.length){const begin=next;next+=20;const batch=calls.slice(begin,begin+20);
  try{const response=await fetch(config.robinhoodRpcUrl,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(batch.map((call,i)=>({jsonrpc:"2.0",id:begin+i,method:"eth_call",params:[call,"latest"]}))),signal:AbortSignal.timeout(10000)});
   if(!response.ok)continue;const data=await response.json() as any;if(!Array.isArray(data))continue;
   for(const r of data)if(Number.isInteger(r.id)&&r.id>=begin&&r.id<begin+batch.length&&typeof r.result==="string"&&/^0x[0-9a-f]{64}$/i.test(r.result)&&!r.error)results[r.id]=r.result;
  }catch{ /* Failed reads remain unknown, never a zero balance. */ }
 }}await Promise.all([worker(),worker()]);return results;
}
export async function scanCatalogBalances(address:string,assets:CatalogToken[],previous:WalletTokenBalance[]=[],read=rpcBatch) {
 const holder=address.toLowerCase().slice(2).padStart(64,"0");
 const raw=await read(assets.map(t=>({to:t.address,data:`0x70a08231${holder}`})));
 if(assets.length&&!raw.some(v=>v!==null))throw httpError("Token balances are temporarily unavailable from Robinhood RPC.",502);
 const held=assets.map((token,i)=>({token,raw:raw[i]})).filter((v):v is {token:CatalogToken;raw:string}=>v.raw!=null&&BigInt(v.raw)>0n);
 const decimals=await read(held.map(v=>({to:v.token.address,data:"0x313ce567"})));
 const tokens:WalletTokenBalance[]=[];const failed=new Set<string>();
 assets.forEach((t,i)=>{if(raw[i]==null)failed.add(t.address.toLowerCase());});
 held.forEach(({token,raw},i)=>{
  if(decimals[i]==null||BigInt(decimals[i]!)>255n){failed.add(token.address.toLowerCase());return;}
  const places=Number(BigInt(decimals[i]!)),balance=formatUnits(BigInt(raw),places),numeric=Number(balance);
  const value=token.priceUsd!=null?numeric*token.priceUsd:null;
  tokens.push({...token,decimals:places,balance,valueUsd:value!=null&&Number.isFinite(value)?value:null});
 });
 for(const old of previous)if(failed.has(old.address.toLowerCase()))tokens.push(old);
 tokens.sort((a,b)=>(b.valueUsd??-1)-(a.valueUsd??-1)||a.symbol.localeCompare(b.symbol));
 return {tokens,partial:failed.size>0,checkedTokens:assets.length};
}
/** Scan all supported MOPAO market contracts directly; no explorer index required. */
export async function robinhoodTokenBalances(address:string):Promise<WalletTokenBalances> {
 if(!/^0x[a-fA-F0-9]{40}$/.test(address))throw httpError("A valid EVM wallet address is required.",400);
 const normalized=address.toLowerCase(),hit=tokenCache.get(normalized);
 if(hit&&hit.expiresAt>Date.now())return hit.value;
 const running=tokenPending.get(normalized);if(running)return running;
 const task=(async()=>{try{
  const scanned=await scanCatalogBalances(address,await catalog(),hit?.value.tokens);
  const value:WalletTokenBalances={address,chainId:4663,...scanned,source:"Mopao Terminal · Robinhood RPC",updatedAt:new Date().toISOString()};
  tokenCache.set(normalized,{value,expiresAt:Date.now()+TOKEN_CACHE_MS});return value;
 }catch(error){if(hit)return {...hit.value,stale:true};throw error;}finally{tokenPending.delete(normalized);}})();tokenPending.set(normalized,task);return task;
}

function httpError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

export async function robinhoodNativeBalance(address: string): Promise<NativeBalance> {
  if (!/^0x[a-fA-F0-9]{40}$/.test(address)) throw httpError("A valid EVM wallet address is required.", 400);
  const normalized = address.toLowerCase();
  const cached = cache.get(normalized);
  if (cached && cached.expiresAt > Date.now()) return cached.value;
  const inFlight = pending.get(normalized);
  if (inFlight) return inFlight;

  const request = (async () => {
    try {
      const response = await fetch(config.robinhoodRpcUrl, {
        method: "POST",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "eth_getBalance", params: [address, "latest"] }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw httpError(`Robinhood Chain RPC returned HTTP ${response.status}.`, response.status === 429 ? 429 : 502);
      const payload = await response.json() as { result?: unknown; error?: { message?: string } };
      if (payload.error) throw httpError(payload.error.message || "Robinhood Chain RPC rejected the balance request.", 502);
      if (typeof payload.result !== "string" || !/^0x[0-9a-f]+$/i.test(payload.result)) {
        throw httpError("Robinhood Chain RPC returned an invalid native balance.", 502);
      }
      const value: NativeBalance = {
        address,
        chainId: CHAIN_ID,
        token: "ETH",
        balanceWei: BigInt(payload.result).toString(),
        updatedAt: new Date().toISOString(),
        rpcSource: config.robinhoodRpcSource,
      };
      cache.set(normalized, { value, expiresAt: Date.now() + CACHE_MS });
      return value;
    } catch (error) {
      const stale = cache.get(normalized)?.value;
      if (stale) return { ...stale, stale: true };
      if (error instanceof Error && "status" in error) throw error;
      throw httpError("Could not reach the Robinhood Chain RPC. Check the server RPC configuration and try again.", 502);
    } finally {
      pending.delete(normalized);
    }
  })();
  pending.set(normalized, request);
  return request;
}

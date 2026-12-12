import './rpc-pool.mjs'; // RPC failover across providers for every chain (wraps fetch, so it comes first)
import './api-gate.mjs'; // first: rate-limits DexScreener / GeckoTerminal for every module
import {createServer} from 'node:http';
import {marketExplorerPage,geckoGet} from './market-explorer.mjs';
import {spotRouter} from './spot-router.mjs';
import {stockNews} from './stock-news.mjs';
import {stockQuotes,startStockQuotes} from './stock-quotes.mjs';
import {stockCandles} from './stock-candles.mjs';
import {primaryMarketPools} from '../shared/market-assets.mjs';
import {screenMarketRisks,okxDiscoveryStatus} from './market-okx-discovery.mjs';
import {limitService} from './spot-limit-service.mjs';
import {reportedLiquidity} from './market-risk.mjs';
import {homeSignals,startHomeSignals} from './home-signals.mjs';
import {homeMarketData} from './home-market-data.mjs';
import {TRADE_CHAINS,isTradeChain,validAddress,isEvm,geckoNetwork} from '../shared/chains.mjs';

// Stay up on stray async errors (a failed provider call must not take the feed down); log them, plus memory every 10 min.
process.on('unhandledRejection', e => console.error('[explorer] unhandled rejection:', String(e?.stack || e).slice(0, 500)));
setInterval(() => { const m = process.memoryUsage(); console.log(`[explorer] memory rss=${Math.round(m.rss / 1048576)}MB heap=${Math.round(m.heapUsed / 1048576)}MB`); }, 600000).unref();

// Other networks only feed cross-chain de-duplication; never let a slow source block the requested one.
const within=(task,ms,fallback)=>Promise.race([task.catch(()=>fallback),new Promise(resolve=>setTimeout(()=>resolve(fallback),ms))]);
const tradeRequests = new Map();

createServer(async (req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  const url = new URL(req.url, 'http://localhost');
  if(url.pathname==='/api/markets/signals'&&req.method==='GET'){res.end(JSON.stringify(await homeSignals()));return;}
  if(url.pathname==='/api/markets/home'&&req.method==='GET') {res.end(JSON.stringify(await homeMarketData()));return;}
  // Newest pools on every DEX of a network (Trenches "New" for chains OKX covers thinly). Same path and paced
  // queue as Spot discovery, so both share one GeckoTerminal budget and cache.
  if(url.pathname==='/api/markets/new-pools'&&req.method==='GET'){
    const chain=url.searchParams.get('chain')||'';
    if(!isTradeChain(chain)){res.writeHead(400);res.end('{}');return;}
    try{const payload=await geckoGet(`/networks/${geckoNetwork(chain)}/new_pools?${new URLSearchParams({include:'base_token,quote_token',page:'1'})}`,60000);res.end(JSON.stringify({chain,observedAt:payload._observedAt||Date.now(),data:payload.data||[],included:payload.included||[]}));}
    catch{res.writeHead(502);res.end('{"error":"New pools unavailable"}');}
    return;
  }
  // Stock quotes are fetched and cached here, never by each visitor's browser.
  if(url.pathname==='/api/markets/stock-quotes'&&req.method==='GET'){
    const body=await stockQuotes();if(!body){res.writeHead(503);res.end('{"error":"Stock prices are unavailable right now."}');return;}
    res.setHeader('Cache-Control','public, max-age=20');res.end(JSON.stringify(body));return;
  }
  if(url.pathname==='/api/markets/stock-candles'&&req.method==='GET'){
    try{const candles=await stockCandles(url.searchParams.get('ticker'),url.searchParams.get('bar'));if(!candles){res.writeHead(404);res.end('{}');return;}res.setHeader('Cache-Control','public, max-age=30');res.end(JSON.stringify({candles}));}catch{res.writeHead(502);res.end('{"error":"Share price history is unavailable right now."}');}return;
  }
  if(url.pathname==='/api/markets/stock-news'&&req.method==='GET'){
    try{const items=await stockNews(url.searchParams.get('ticker'));if(!items){res.writeHead(404);res.end('{}');return;}res.end(JSON.stringify({items}));}catch{res.writeHead(502);res.end('{"error":"News is unavailable right now."}');}return;
  }
  if(url.pathname==='/api/markets/liquidity'&&req.method==='GET'){
    const chain=url.searchParams.get('chain'),address=url.searchParams.get('address');
    if(!isTradeChain(chain)||!validAddress(chain,address||'')){res.writeHead(400);res.end('{}');return;}
    try{res.end(JSON.stringify(await reportedLiquidity(chain,address)));}catch{res.writeHead(502);res.end('{"error":"Liquidity status unavailable"}');}return;
  }
  if(url.pathname.startsWith('/api/markets/limit/')){
    try{
      const action=url.pathname.slice('/api/markets/limit/'.length);
      if(req.method==='GET'&&action==='status'){res.end(JSON.stringify(limitService.status()));return;}
      if(req.method==='GET'&&action==='orders'){res.end(JSON.stringify(await limitService.orders({chain:url.searchParams.get('chain'),wallet:url.searchParams.get('wallet'),history:url.searchParams.get('history')==='true',cursor:url.searchParams.get('cursor')||'',token:url.searchParams.get('token')||''})));return;}
      const origin=req.headers.origin;
      if(req.method!=='POST'||!['prepare','submit','cancel'].includes(action)){res.writeHead(404);res.end('{}');return;}
      if(origin&&!/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/.test(origin)){res.writeHead(403);res.end('{"error":"Origin not allowed"}');return;}
      let raw='';for await(const chunk of req){raw+=chunk;if(raw.length>24000)throw Error('Request too large');}
      const key='limit:'+req.socket.remoteAddress+':'+action,now=Date.now();
      if(now-(tradeRequests.get(key)||0)<1000)throw Error('Wait a moment before another order request');
      tradeRequests.set(key,now);
      res.end(JSON.stringify(await limitService[action](JSON.parse(raw))));
    }catch(error){res.writeHead(422);res.end(JSON.stringify({error:error.message||'Limit order unavailable'}));}
    return;
  }
  if (url.pathname === '/api/markets/sources' && req.method === 'GET') {res.end(JSON.stringify({okx:okxDiscoveryStatus()}));return;}
  if (url.pathname === '/api/markets/routers' && req.method === 'GET') {res.end(JSON.stringify(spotRouter.status())); return;}
  if (['/api/markets/trade-quote', '/api/markets/trade-execute'].includes(url.pathname) && req.method === 'POST') {
    const origin = req.headers.origin;
    if (origin && !/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.\d+\.\d+)(:\d+)?$/.test(origin)) {res.writeHead(403);res.end('{"error":"Origin not allowed"}');return;}
    try {
      let raw = '';for await (const chunk of req) {raw += chunk;if (raw.length > 16000) throw Error('Request too large');}
      const input = JSON.parse(raw);
      if (url.pathname.endsWith('trade-quote')) {
        res.end(JSON.stringify(await spotRouter.quote(input)));
      } else res.end(JSON.stringify(await spotRouter.execute(input)));
    } catch (error) {res.writeHead(422);res.end(JSON.stringify({error:error.message || 'Spot trade unavailable'}));}
    return;
  }
  if (url.pathname !== '/api/markets') {res.writeHead(404); res.end('{}'); return;}
  const chain = url.searchParams.get('chain') || '501', kind = url.searchParams.get('kind') || 'all';
  const page = Number(url.searchParams.get('page') || '1'), search = (url.searchParams.get('search') || '').trim();
  if (!isTradeChain(chain) || !['all', 'new'].includes(kind) || !Number.isInteger(page) || page < 1 || page > 10 || search.length > 100) {res.writeHead(400); res.end('{"error":"Invalid market filter"}'); return;}
  try {
    const results = await Promise.all(TRADE_CHAINS.map(network => network === chain ? marketExplorerPage(network, kind, page, search) : within(marketExplorerPage(network, kind, page, search), 2500, {chain: network, pools: []})));
    const result = results.find(r => r.chain === chain);
    const riskRows = await screenMarketRisks(results.flatMap(r => r.pools),{schedule:true});
    // Missing or pending risk data must not delist retained market assets.
    const pools = primaryMarketPools(riskRows.filter(pool=>pool.riskStatus!=='blocked')).filter(pool=>pool.chain===chain);
    const riskPending = primaryMarketPools(riskRows.filter(pool=>pool.riskStatus==='unknown')).filter(pool=>pool.chain===chain).length;
    res.end(JSON.stringify({...result,pools,riskPending}));
  }
  catch {res.writeHead(502); res.end('{"error":"Market data temporarily unavailable. Try again shortly."}');}
}).listen(3104, '127.0.0.1', () => console.log('Mopao Market Explorer ready on 3104'));

startStockQuotes();
startHomeSignals(async()=>{const results=await Promise.all(TRADE_CHAINS.map(chain=>within(marketExplorerPage(chain,'all',1,''),20000,{chain,pools:[]})));return await screenMarketRisks(primaryMarketPools(results.flatMap(r=>r.pools)),{schedule:true});});

const fs=await import('node:fs/promises');
const symbols=['GOOGL','META','AMD','NFLX','COIN'];
const reg=await fetch('https://api.robinhood.com/rhj/assets').then(r=>r.json());
const prices=await fetch('https://api.robinhood.com/rhj/prices').then(r=>r.json());
for(const symbol of symbols){
 const a=reg.assets.find(a=>a.tokenSymbol===symbol&&a.status==='ASSET_STATUS_ACTIVE');const address=a.deployments.find(d=>d.chainId===4663).contractAddress;
 const logo=await fetch(a.logoUrl);if(!logo.ok)throw Error('Logo '+symbol);await fs.writeFile('web/public/stock-logos/'+symbol.toLowerCase()+'.png',new Uint8Array(await logo.arrayBuffer()));
 const headers={'x-cg-demo-api-key':process.env.COINGECKO_DEMO_API_KEY};
 const p=await fetch('https://api.coingecko.com/api/v3/onchain/networks/robinhood/tokens/'+address+'/pools',{headers}).then(r=>r.json());
 const pool=p.data?.find(p=>[p.relationships.base_token.data.id.toLowerCase(),p.relationships.quote_token.data.id.toLowerCase()].includes('robinhood_0x5fc5360d0400a0fd4f2af552add042d716f1d168'));
 const q=prices.quotes.find(q=>q.tokenSymbol===symbol);
 const routes=[];for(const [tokenIn,tokenOut,amountIn] of [['0x5fc5360d0400a0fd4f2af552add042d716f1d168',address,'1000000'],[address,'0x5fc5360d0400a0fd4f2af552add042d716f1d168','1000000000000000']]){const r=await fetch('https://aggregator-api.kyberswap.com/robinhood/api/v1/routes?'+new URLSearchParams({tokenIn,tokenOut,amountIn}),{headers:{'x-client-id':'mopaoprotocol'}}).then(r=>r.json());routes.push(r.code===0&&BigInt(r.data?.routeSummary?.amountOut??0)>0n);}
 console.log(JSON.stringify({symbol,official:true,quote:!!q,pool:pool?.attributes.address,buyRoute:routes[0],sellRoute:routes[1],logo:logo.status}));
}

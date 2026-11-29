import {createHmac, createHash, randomUUID, createPublicKey, verify} from 'node:crypto';
import {createRequire} from 'node:module';
import {formatUnits,decodeAbiParameters,parseAbiParameters} from 'viem';
import {tradeConfiguration} from './trade-config.mjs';
import {assertMarketTradable} from './market-risk.mjs';
import {EVM_CHAINS,TRADE_CHAINS,isEvm,isTradeChain,validAddress,sameAddress,feeRecipientKey} from '../shared/chains.mjs';
const requireWeb = createRequire(new URL('../web/package.json', import.meta.url));
const {VersionedTransaction} = requireWeb('@solana/web3.js');
const bs58 = requireWeb('bs58').default;
const EVM_NATIVE='0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', SOL='So11111111111111111111111111111111111111112';
const address=validAddress;
const positive=v=>typeof v==='string'&&/^\d+$/.test(v)&&BigInt(v)>0n;
const number=v=>v==null||v===''||!Number.isFinite(Number(v))?null:Number(v);
const same=sameAddress;
const solMint=v=>v==='11111111111111111111111111111111'?SOL:v;
const native=(chain,v)=>isEvm(chain)?v.toLowerCase()===EVM_NATIVE:solMint(v)===SOL;
// 0x AllowanceHolder (Cancun and Shanghai deployments) per 0x docs; never approve a transaction destination.
// KyberSwap MetaAggregationRouterV2 (same address on every chain) and its swap() calldata layout.
const KYBER_ROUTER='0x6131b5fae19ea4f9d964eac0408e4408b66337b5';
const KYBER_SWAP_PARAMS=parseAbiParameters('(address callTarget,address approveTarget,bytes targetData,(address srcToken,address dstToken,address[] srcReceivers,uint256[] srcAmounts,address[] feeReceivers,uint256[] feeAmounts,address dstReceiver,uint256 amount,uint256 minReturnAmount,uint256 flags,bytes permit) desc,bytes clientData)');
const ZEROX_ALLOWANCE_HOLDERS=['0x0000000000001ff3684f28c67538d4d072c22734','0x0000000000005e88410ccdfade4a5efae4b49562'];
const requestHeaders=origin=>({'Content-Type':'application/json',...origin});
export function routerAvailability(env=process.env){
 const okx={provider:'OKX',configured:Boolean(env.OKX_API_KEY&&env.OKX_SECRET_KEY&&env.OKX_API_PASSPHRASE)};
 return Object.fromEntries(TRADE_CHAINS.map(chain=>[chain,isEvm(chain)?[...(EVM_CHAINS[chain].zeroX===false?[]:[{provider:'0x',configured:Boolean(env.ZEROX_API_KEY?.trim())}]),okx,...(chain==='56'?[]:[{provider:'KyberSwap',configured:true}])]:[{provider:'Jupiter',configured:Boolean(env.JUPITER_API_KEY&&address('501',env.JUPITER_REFERRAL_ACCOUNT))},okx]]));
}
export function validateSpotInput(input){
 const {chain,from,to,amount,wallet,slippage}=input;
 if(!isTradeChain(chain)||![from,to,wallet].every(v=>address(chain,v))||same(chain,from,to)||!positive(amount)||amount.length>78)throw Error('Invalid spot trade request');
 if(slippage!=='auto'&&(!Number.isFinite(Number(slippage))||Number(slippage)<=0||Number(slippage)>15))throw Error('Invalid slippage');
 const impact=Number(input.maxPriceImpact??10);
 if(!Number.isFinite(impact)||impact<=0||impact>50)throw Error('Invalid price impact limit');
 return {...input,from:isEvm(chain)?from.toLowerCase():from,to:isEvm(chain)?to.toLowerCase():to,impact};
}
function evmTransaction(tx,wallet){
 if(!address('56',tx?.to)||!/^0x[0-9a-f]+$/i.test(tx?.data||'')||!/^\d+$/.test(String(tx?.value??0))||(tx.from&&!same('56',tx.from,wallet)))throw Error('Invalid router transaction');
 return {to:tx.to,from:wallet,data:tx.data,value:String(tx.value??0),gas:tx.gas};
}
export function validateSolTransaction(encoded,wallet){
 const tx=VersionedTransaction.deserialize(Buffer.from(encoded,'base64'));
 if(tx.version!==0)throw Error('Unsupported transaction version');
 const keys=tx.message.staticAccountKeys.slice(0,tx.message.header.numRequiredSignatures).map(k=>k.toBase58());
 if(!keys.includes(wallet))throw Error('Transaction does not require your wallet signature');
 return tx;
}
export function selectSpotQuote(candidates,prices={}){
 if(!candidates.length)throw Error('No executable Spot route with the Mopao fee is available');
 if(!candidates.every(q=>positive(q.outRaw)&&positive(q.minOutRaw??q.outRaw)&&Number.isInteger(q.outputDecimals)&&q.outputDecimals>=0&&q.outputDecimals<=30))throw Error('Invalid comparison quote');
 // Solana: Jupiter's gas estimate includes refundable token-account rent while OKX's excludes its wSOL/ATA rent,
 // so gas isn't comparable. Compare quoted output and prefer Jupiter within 0.5% (one rent deposit, no temp wSOL account).
 const jupiter=candidates.find(c=>c.provider==='Jupiter');
 if(jupiter){
  const best=candidates.reduce((m,c)=>BigInt(c.outRaw)>m?BigInt(c.outRaw):m,0n);
  const sorted=[...candidates].sort((a,b)=>{const aOut=BigInt(a.outRaw),bOut=BigInt(b.outRaw);return aOut===bOut?a.provider.localeCompare(b.provider):aOut>bOut?-1:1;});
  const pick=BigInt(jupiter.outRaw)*1000n>=best*995n?jupiter:sorted[0];
  const ordered=[pick,...sorted.filter(c=>c!==pick)];
  return {...pick,comparisonBasis:'quoted-output',compared:ordered.map(q=>({provider:q.provider,estimatedReceive:formatUnits(BigInt(q.outRaw),q.outputDecimals),estimatedGasUsd:q.gasUsd??null}))};
 }
 const allGasKnown=candidates.every(c=>c.gasUsd!=null&&Number.isFinite(c.gasUsd))&&prices.output>0;
 const score=q=>Number(formatUnits(BigInt(q.outRaw),q.outputDecimals))*(prices.output||1)-(allGasKnown?q.gasUsd:0);
 const sorted=[...candidates].sort((a,b)=>{
  if(allGasKnown)return score(b)-score(a)||a.provider.localeCompare(b.provider);
  const aOut=BigInt(a.outRaw),bOut=BigInt(b.outRaw);return aOut===bOut?a.provider.localeCompare(b.provider):aOut>bOut?-1:1;
 });
 return {...sorted[0],comparisonBasis:allGasKnown?'net-after-estimated-gas':'quoted-output',compared:sorted.map(q=>({provider:q.provider,estimatedReceive:formatUnits(BigInt(q.outRaw),q.outputDecimals),estimatedGasUsd:q.gasUsd??null}))};
}
export function createSpotRouter({env=process.env,fetcher=fetch,clock=Date.now,riskCheck=assertMarketTradable}={}){
 const orders=new Map();
 async function json(url,options={}){
  const response=await fetcher(url,{signal:AbortSignal.timeout(15000),...options});
  const body=await response.json();if(!response.ok)throw Error('Router request unavailable');return body;
 }
 async function okx(path,body){
  if(!env.OKX_API_KEY||!env.OKX_SECRET_KEY||!env.OKX_API_PASSPHRASE)throw Error('OKX is not configured');
  const timestamp=new Date(clock()).toISOString(),method=body?'POST':'GET',payload=body?JSON.stringify(body):'';
  const data=await json('https://web3.okx.com'+path,{method,headers:requestHeaders({'OK-ACCESS-KEY':env.OKX_API_KEY,'OK-ACCESS-PASSPHRASE':env.OKX_API_PASSPHRASE,'OK-ACCESS-TIMESTAMP':timestamp,'OK-ACCESS-SIGN':createHmac('sha256',env.OKX_SECRET_KEY).update(timestamp+method+path+payload).digest('base64')}),...(body?{body:payload}:{})});
  if(data.code!=='0'||!Array.isArray(data.data))throw Error('OKX route unavailable');return data.data;
 }
 async function evmTokenInfo(chain,address){
  // Brand-new tokens (e.g. Zora coins) can be missing from OKX: read decimals/symbol from the contract itself.
  const call=async data=>{const r=await json(EVM_CHAINS[chain].rpc(env),{method:'POST',headers:requestHeaders(),body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_call',params:[{to:address,data},'latest']})});if(r.error||!/^0x[0-9a-f]*$/i.test(r.result||''))throw Error('Token metadata unavailable');return r.result;};
  const [d,sym]=await Promise.all([call('0x313ce567'),call('0x95d89b41').catch(()=>'0x')]);
  let symbol=null;try{if(sym.length>=194){const len=Number(BigInt('0x'+sym.slice(66,130)));symbol=Buffer.from(sym.slice(130,130+len*2),'hex').toString('utf8').replace(/[^ -~]/g,'')||null;}}catch{/* symbol optional */}
  return {decimal:String(Number(BigInt(d))),tokenSymbol:symbol};
 }
 async function metadata(input){
  let list=[];try{list=await okx('/api/v6/dex/market/token/basic-info',[{chainIndex:input.chain,tokenContractAddress:input.to}, {chainIndex:input.chain,tokenContractAddress:input.from}]);}catch(error){if(!isEvm(input.chain))throw error;}
  let token=list.find(t=>same(input.chain,t.tokenContractAddress,input.to));
  if(!token&&isEvm(input.chain))token=await evmTokenInfo(input.chain,input.to).catch(()=>undefined);
  const decimals=Number(token?.decimal);if(!Number.isInteger(decimals)||decimals<0||decimals>30)throw Error('Output token decimals unavailable');
  let inputToken=list.find(t=>same(input.chain,t.tokenContractAddress,input.from));
  if(!inputToken&&isEvm(input.chain)&&!native(input.chain,input.from))inputToken=await evmTokenInfo(input.chain,input.from).catch(()=>undefined);
  const inputDecimals=native(input.chain,input.from)?(isEvm(input.chain)?18:9):Number(inputToken?.decimal);
  if(!Number.isInteger(inputDecimals)||inputDecimals<0||inputDecimals>30)throw Error('Input token decimals unavailable');
  return {decimals,inputDecimals,symbol:token.tokenSymbol};
 }
 async function prices(input){
  try{
   // BSC keeps WBNB pricing; OKX prices the 0xeee native placeholder on the other EVM chains.
   const n=input.chain==='56'?EVM_CHAINS['56'].wrapped:isEvm(input.chain)?EVM_NATIVE:SOL;
   const output=native(input.chain,input.to)?n:input.to;
   const from=native(input.chain,input.from)?n:input.from;
   const rows=await okx('/api/v6/dex/market/price-info',[{chainIndex:input.chain,tokenContractAddress:output},{chainIndex:input.chain,tokenContractAddress:n},{chainIndex:input.chain,tokenContractAddress:from}]);
   return {input:number(rows.find(r=>same(input.chain,r.tokenContractAddress,from))?.price),output:number(rows.find(r=>same(input.chain,r.tokenContractAddress,output))?.price),native:number(rows.find(r=>same(input.chain,r.tokenContractAddress,n))?.price)};
  }catch{return {};}
 }
 async function zeroX(i,config,meta,price){
  if(!env.ZEROX_API_KEY)throw Error('0x is not configured');
  const params=new URLSearchParams({chainId:i.chain,sellToken:i.from,buyToken:i.to,sellAmount:i.amount,taker:i.wallet,slippageBps:String(Math.round((i.slippage==='auto'?1:Number(i.slippage))*100)),swapFeeRecipient:config.recipients.bsc,swapFeeBps:String(config.feeBps),swapFeeToken:i.from});
  const b=await json('https://api.0x.org/swap/allowance-holder/quote?'+params,{headers:{'0x-api-key':env.ZEROX_API_KEY,'0x-version':'v2'}});
  if(b.liquidityAvailable!==true||!positive(b.buyAmount)||!positive(b.minBuyAmount)||!same('56',b.sellToken,i.from)||!same('56',b.buyToken,i.to)||b.sellAmount!==i.amount)throw Error('Invalid 0x quote');
  const fee=b.fees?.integratorFee;
  if(!fee||!same('56',fee.token,i.from)||!positive(fee.amount)||BigInt(fee.amount)!==BigInt(i.amount)*BigInt(config.feeBps)/10000n)throw Error('0x did not confirm the Mopao fee');
  const inputUsd=Number(formatUnits(BigInt(i.amount),meta.inputDecimals))*(price.input||0),outputUsd=Number(formatUnits(BigInt(b.buyAmount),meta.decimals))*(price.output||0);
  const impact=number(b.estimatedPriceImpact)!=null?Math.abs(Number(b.estimatedPriceImpact))*100:inputUsd>0&&outputUsd>0?Math.max(0,(1-outputUsd/inputUsd)*100):null;
  // Unknown impact is allowed (common on new tokens): slippage/minOut still bounds execution. A reported impact above the limit is rejected.
  if(impact!=null&&impact>i.impact)throw Error('Price impact exceeds your limit');
  const tx=evmTransaction(b.transaction,i.wallet);let approval;
  if(!native('56',i.from)&&b.issues?.allowance){
   const spender=b.issues.allowance.spender;
   // Only approve the documented AllowanceHolder, never a transaction destination.
   if(!ZEROX_ALLOWANCE_HOLDERS.includes(String(spender).toLowerCase()))throw Error('Unexpected 0x allowance target');
   if(BigInt(b.issues.allowance.actual||'0')<BigInt(i.amount))approval={to:i.from,data:'0x095ea7b3'+spender.slice(2).padStart(64,'0')+BigInt(i.amount).toString(16).padStart(64,'0')};
  }
  const gasRaw=number(b.totalNetworkFee),gasUsd=gasRaw!=null&&price.native>0?gasRaw/1e18*price.native:null;
  return {provider:'0x',transaction:tx,approval,outRaw:b.buyAmount,minOutRaw:b.minBuyAmount,gasUsd:approval?null:gasUsd,outputDecimals:meta.decimals,priceImpact:impact,resolvedSlippage:i.slippage==='auto'?1:Number(i.slippage),expiresAt:clock()+20000};
 }
 async function kyber(i,config,meta,price){
  // KyberSwap reaches pools 0x/OKX skip (e.g. Uniswap V4 hook pools of Zora coins). The Mopao fee is charged on the
  // input and verified inside the signed calldata, never trusted from the API summary alone.
  const recipient=config.recipients.bsc,slug=EVM_CHAINS[i.chain].key,base=`https://aggregator-api.kyberswap.com/${slug}/api/v1/`,headers={'x-client-id':'mopaoprotocol'};
  const route=await json(base+'routes?'+new URLSearchParams({tokenIn:i.from,tokenOut:i.to,amountIn:i.amount,origin:i.wallet,feeAmount:String(config.feeBps),isInBps:'true',chargeFeeBy:'currency_in',feeReceiver:recipient}),{headers});
  const summary=route.data?.routeSummary,fee=summary?.extraFee;
  if(route.code!==0||!summary||!same(i.chain,route.data.routerAddress,KYBER_ROUTER)||!same(i.chain,summary.tokenIn,i.from)||!same(i.chain,summary.tokenOut,i.to)||summary.amountIn!==i.amount||!positive(summary.amountOut))throw Error('Invalid KyberSwap quote');
  if(!fee||String(fee.feeAmount)!==String(config.feeBps)||fee.isInBps!==true||!same(i.chain,fee.feeReceiver,recipient)||fee.chargeFeeBy!=='currency_in')throw Error('KyberSwap did not confirm the Mopao fee');
  const inUsd=number(summary.amountInUsd),outUsd=number(summary.amountOutUsd);
  // Kyber reports amountOutUsd 0 when it has no price for a brand-new token: that is unknown impact, not 100%.
  const impact=inUsd>0&&outUsd>0?Math.max(0,(1-outUsd/inUsd)*100):null;
  if(impact!=null&&impact>i.impact)throw Error('Price impact exceeds your limit');
  const slippage=i.slippage==='auto'?1:Number(i.slippage);
  const built=await json(base+'route/build',{method:'POST',headers:requestHeaders(headers),body:JSON.stringify({routeSummary:summary,sender:i.wallet,recipient:i.wallet,slippageTolerance:Math.round(slippage*100),deadline:Math.floor(clock()/1000)+120,source:'mopaoprotocol'})});
  const b=built.data;
  if(built.code!==0||!b||!same(i.chain,b.routerAddress,KYBER_ROUTER)||b.amountIn!==i.amount||!positive(b.amountOut)||!/^0xe21fd0e9[0-9a-f]+$/i.test(b.data||''))throw Error('Invalid KyberSwap transaction');
  const [execution]=decodeAbiParameters(KYBER_SWAP_PARAMS,'0x'+b.data.slice(10)),desc=execution.desc;
  const minimum=BigInt(b.amountOut)*BigInt(10000-Math.round(slippage*100))/10000n;
  if(!same(i.chain,desc.srcToken,i.from)||!same(i.chain,desc.dstToken,i.to)||!same(i.chain,desc.dstReceiver,i.wallet)||desc.amount!==BigInt(i.amount)||desc.minReturnAmount<minimum||desc.minReturnAmount<=0n||desc.permit!=='0x')throw Error('KyberSwap transaction does not match the reviewed swap');
  if(desc.feeReceivers.length!==1||!same(i.chain,desc.feeReceivers[0],recipient)||desc.feeAmounts.length!==1||desc.feeAmounts[0]!==BigInt(config.feeBps))throw Error('KyberSwap transaction does not carry the Mopao fee');
  const value=String(b.transactionValue??(native(i.chain,i.from)?i.amount:'0'));
  if(!/^\d+$/.test(value)||BigInt(value)!==(native(i.chain,i.from)?BigInt(i.amount):0n))throw Error('Unexpected KyberSwap native value');
  let approval;
  if(!native(i.chain,i.from)){
   const rpc=await json(EVM_CHAINS[i.chain].rpc(env),{method:'POST',headers:requestHeaders(),body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_call',params:[{to:i.from,data:'0xdd62ed3e'+i.wallet.slice(2).padStart(64,'0')+KYBER_ROUTER.slice(2).padStart(64,'0')},'latest']})});
   if(rpc.error||!rpc.result)throw Error('Allowance unavailable');
   if(BigInt(rpc.result)<BigInt(i.amount))approval={to:i.from,data:'0x095ea7b3'+KYBER_ROUTER.slice(2).padStart(64,'0')+BigInt(i.amount).toString(16).padStart(64,'0')};
  }
  const gasUsd=number(b.gasUsd??summary.gasUsd);
  return {provider:'KyberSwap',transaction:{to:b.routerAddress,from:i.wallet,data:b.data,value,gas:/^\d+$/.test(String(b.gas))?String(b.gas):undefined},approval,outRaw:b.amountOut,minOutRaw:desc.minReturnAmount.toString(),outputDecimals:meta.decimals,priceImpact:impact,resolvedSlippage:slippage,gasUsd:approval?null:gasUsd,expiresAt:clock()+20000};
 }
 async function okxSwap(i,config,meta){
  const recipient=config.recipients[feeRecipientKey(i.chain)];
  const from=i.chain==='501'&&native(i.chain,i.from)?'11111111111111111111111111111111':i.from;
  const to=i.chain==='501'&&native(i.chain,i.to)?'11111111111111111111111111111111':i.to;
  const params=new URLSearchParams({chainIndex:i.chain,fromTokenAddress:from,toTokenAddress:to,amount:i.amount,userWalletAddress:i.wallet,slippagePercent:String(i.slippage==='auto'?1:i.slippage),feePercent:String(config.feePercent),fromTokenReferrerWalletAddress:recipient,priceImpactProtectionPercent:String(i.impact)});
  if(i.slippage==='auto'){params.set('autoSlippage','true');params.set('maxAutoSlippagePercent','15');}
  if(i.chain==='501')params.set('solanaTransactionVersion','V0');
  const [b]=await okx('/api/v6/dex/aggregator/swap?'+params),r=b?.routerResult;
  if(!b?.tx||!positive(r?.toTokenAmount)||!same(i.chain,r.fromToken?.tokenContractAddress,from)||!same(i.chain,r.toToken?.tokenContractAddress,to)||r.fromTokenAmount!==i.amount)throw Error('Invalid OKX quote');
  const impact=number(r.priceImpactPercent);if(impact!=null&&Math.abs(impact)>i.impact)throw Error('Price impact exceeds your limit');
  const resolvedSlippage=i.slippage==='auto'?number(b.tx.slippagePercent):Number(i.slippage);
  if(resolvedSlippage==null||resolvedSlippage<=0||resolvedSlippage>15)throw Error('Slippage cannot be verified');
  let tx,approval;
  if(i.chain==='501'){
   tx=Buffer.from(bs58.decode(b.tx.data)).toString('base64');validateSolTransaction(tx,i.wallet);
  }else{
   tx=evmTransaction(b.tx,i.wallet);
   if(!native(i.chain,i.from)){
    const [a]=await okx('/api/v6/dex/aggregator/approve-transaction?'+new URLSearchParams({chainIndex:i.chain,tokenContractAddress:i.from,approveAmount:i.amount}));
    if(!address('56',a?.dexContractAddress))throw Error('Approval unavailable');
    const rpc=await json(EVM_CHAINS[i.chain].rpc(env),{method:'POST',headers:requestHeaders(),body:JSON.stringify({jsonrpc:'2.0',id:1,method:'eth_call',params:[{to:i.from,data:'0xdd62ed3e'+i.wallet.slice(2).padStart(64,'0')+a.dexContractAddress.slice(2).padStart(64,'0')},'latest']})});
    if(rpc.error||!rpc.result)throw Error('Allowance unavailable');
    if(BigInt(rpc.result)<BigInt(i.amount))approval={to:i.from,data:'0x095ea7b3'+a.dexContractAddress.slice(2).padStart(64,'0')+BigInt(i.amount).toString(16).padStart(64,'0')};
   }
  }
  const out=BigInt(r.toTokenAmount),min=b.tx.minReceiveAmount;
  return {provider:'OKX',transaction:tx,approval,outRaw:r.toTokenAmount,minOutRaw:positive(min)?min:(out*BigInt(10000-Math.ceil(resolvedSlippage*100))/10000n).toString(),outputDecimals:meta.decimals,resolvedSlippage,gasUsd:!approval&&number(r.tradeFee)>=0?number(r.tradeFee):null,priceImpact:impact,expiresAt:clock()+20000};
 }
 async function verifyReferral(recipient,mint){
  const rpc=async(method,params)=>{
   const response=await json(env.SOLANA_RPC_URL||'https://api.mainnet-beta.solana.com',{method:'POST',headers:requestHeaders(),body:JSON.stringify({jsonrpc:'2.0',id:1,method,params})});
   if(response.error)throw Error('Referral account verification unavailable');return response.result;
  };
  const account=(await rpc('getAccountInfo',[env.JUPITER_REFERRAL_ACCOUNT,{encoding:'base64',commitment:'confirmed'}]))?.value;
  const data=Buffer.from(account?.data?.[0]||'','base64');
  const discriminator=createHash('sha256').update('account:ReferralAccount').digest().subarray(0,8);
  if(account?.owner!=='REFER4ZgmyYx9c6He5XfaTMiGfdLwRnkV4RPp9t9iF3'||data.length<72||!data.subarray(0,8).equals(discriminator)||bs58.encode(data.subarray(8,40))!==recipient||bs58.encode(data.subarray(40,72))!=='DkiqsTrw1u1bYFumumC7sCG2S8K25qc2vemJFHyW2wJc')throw Error('Jupiter referral beneficiary does not match the Mopao fee wallet');
  const accounts=await rpc('getTokenAccountsByOwner',[env.JUPITER_REFERRAL_ACCOUNT,{mint},{encoding:'jsonParsed',commitment:'confirmed'}]);
  if(!accounts?.value?.some(a=>['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA','TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'].includes(a.account?.owner)&&a.account?.data?.parsed?.info?.mint===mint&&a.account.data.parsed.info.owner===env.JUPITER_REFERRAL_ACCOUNT))throw Error('Jupiter referral token account is not initialized');
 }
 async function jupiter(i,config,meta,price){
  if(!env.JUPITER_API_KEY||!address('501',env.JUPITER_REFERRAL_ACCOUNT))throw Error('Jupiter referral is not configured');
  const params=new URLSearchParams({inputMint:solMint(i.from),outputMint:solMint(i.to),amount:i.amount,taker:i.wallet,referralAccount:env.JUPITER_REFERRAL_ACCOUNT,referralFee:String(config.feeBps),maxSupportedTransactionVersion:'0'});
  if(i.slippage!=='auto')params.set('slippageBps',String(Math.round(Number(i.slippage)*100)));
  const b=await json('https://api.jup.ag/swap/v2/order?'+params,{headers:{'x-api-key':env.JUPITER_API_KEY}});
  if(!b.transaction||!b.requestId||b.taker!==i.wallet||b.inputMint!==solMint(i.from)||b.outputMint!==solMint(i.to)||b.inAmount!==i.amount||!positive(b.outAmount)||!positive(b.otherAmountThreshold))throw Error('Invalid Jupiter order');
  // No silent fallback to a normal Jupiter platform fee: the referral must be active.
  if(b.referralAccount!==env.JUPITER_REFERRAL_ACCOUNT||Number(b.feeBps)!==config.feeBps||Number(b.platformFee?.feeBps)!==config.feeBps)throw Error('Jupiter did not confirm the Mopao referral fee');
  const slip=number(b.slippageBps),impact=number(b.priceImpact);
  if(slip==null||slip<=0||slip>1500)throw Error('Jupiter execution settings could not be verified');
  if(impact!=null&&Math.abs(impact)>i.impact)throw Error('Price impact exceeds your limit');
  if(!address('501',b.feeMint))throw Error('Invalid Jupiter fee mint');
  await verifyReferral(config.recipients.solana,b.feeMint);
  validateSolTransaction(b.transaction,i.wallet);
  const network=[['signatureFeeLamports','signatureFeePayer'],['prioritizationFeeLamports','prioritizationFeePayer'],['rentFeeLamports','rentFeePayer']];
  let lamports=0,known=true;
  for(const [amount,payer] of network){if(number(b[amount])==null||!b[payer])known=false;else if(b[payer]===i.wallet)lamports+=Number(b[amount]);}
  const expiry=Date.parse(b.expireAt||'');
  return {provider:'Jupiter',transaction:b.transaction,jupiterRequestId:b.requestId,outRaw:b.outAmount,minOutRaw:b.otherAmountThreshold,outputDecimals:meta.decimals,resolvedSlippage:slip/100,priceImpact:impact,gasUsd:known&&price.native>0?lamports/1e9*price.native:null,expiresAt:Math.min(clock()+20000,Number.isFinite(expiry)?expiry:Infinity)};
 }
 async function quote(input){
  const i=validateSpotInput(input),config=tradeConfiguration(env);
  const recipient=config.recipients[feeRecipientKey(i.chain)];if(!recipient||config.feeBps<=0)throw Error('Mopao fee recipient is not configured');
  await Promise.all([riskCheck(i.chain,i.from),riskCheck(i.chain,i.to)]);
  const [meta,price]=await Promise.all([metadata(i),prices(i)]);
  const available=routerAvailability(env)[i.chain].filter(p=>p.configured);
  const results=await Promise.allSettled(available.map(p=>p.provider==='0x'?zeroX(i,config,meta,price):p.provider==='Jupiter'?jupiter(i,config,meta,price):p.provider==='KyberSwap'?kyber(i,config,meta,price):okxSwap(i,config,meta)));
  const candidates=results.filter(r=>r.status==='fulfilled').map(r=>r.value).filter(q=>q.expiresAt>clock()+3000);
  if(!candidates.length)throw Error(results.map((r,index)=>r.status==='rejected'?available[index].provider+': '+String(r.reason?.message||'Route unavailable').slice(0,160):'').filter(Boolean).join('; ')||'No configured trading router');
  const winner=selectSpotQuote(candidates,price),id=randomUUID();
  for(const [key,value]of orders)if(value.expiresAt<=clock())orders.delete(key);
  if(orders.size>=500)orders.delete(orders.keys().next().value);
  if(winner.provider==='Jupiter')orders.set(id,{...winner,wallet:i.wallet});
  const {jupiterRequestId,...publicQuote}=winner;
  return {...publicQuote,id,chain:i.chain,feePercent:config.feePercent,feeRecipient:recipient,execution:winner.provider==='Jupiter'?'jupiter':'wallet',outputSymbol:meta.symbol,rate:{amountOut:formatUnits(BigInt(winner.outRaw),meta.decimals),minAmountOut:formatUnits(BigInt(winner.minOutRaw),meta.decimals),priceImpact:winner.priceImpact??null},unavailableProviders:available.filter((_,index)=>results[index].status==='rejected').map(p=>p.provider)};
 }
 async function execute({id,signedTransaction}){
  const order=orders.get(id);
  if(!order||order.expiresAt<=clock())throw Error('Spot quote expired. Request a fresh quote');
  if(typeof signedTransaction!=='string'||signedTransaction.length>12000)throw Error('Invalid signed transaction');
  const signed=validateSolTransaction(signedTransaction,order.wallet),original=validateSolTransaction(order.transaction,order.wallet);
  const message=Buffer.from(signed.message.serialize());
  if(!message.equals(Buffer.from(original.message.serialize())))throw Error('Signed transaction does not match the reviewed quote');
  const index=signed.message.staticAccountKeys.findIndex(k=>k.toBase58()===order.wallet);
  const key=createPublicKey({key:Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),bs58.decode(order.wallet)]),format:'der',type:'spki'});
  if(!verify(null,message,key,signed.signatures[index]))throw Error('Wallet signature is invalid');
  if(!order.executionPromise)order.executionPromise=(async()=>{
   const result=await json('https://api.jup.ag/swap/v2/execute',{method:'POST',headers:requestHeaders({'x-api-key':env.JUPITER_API_KEY}),body:JSON.stringify({requestId:order.jupiterRequestId,signedTransaction})});
   if(!result.signature||result.status==='Failed')throw Error('Jupiter execution failed. Check wallet history before retrying');
   return {signature:result.signature,status:result.status};
  })();
  return order.executionPromise;
 }
 return {quote,execute,status:()=>routerAvailability(env)};
}
export const spotRouter=createSpotRouter();

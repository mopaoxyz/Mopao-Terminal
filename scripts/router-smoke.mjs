import {createSpotRouter} from './spot-router.mjs';
const diagnostics=[];
const fetcher=async(url,options)=>{
 const response=await fetch(url,options);
 const provider=String(url).includes('api.0x.org')?'0x':String(url).includes('api.jup.ag')?'Jupiter':String(url).includes('web3.okx.com')?'OKX':'RPC';
 const clone=await response.clone().json().catch(()=>({}));
 let reason=provider==='Jupiter'&&(!response.ok||!clone.transaction)?JSON.stringify({error:clone.error,errorCode:clone.errorCode,errorMessage:clone.errorMessage,platformFee:clone.platformFee,feeMint:clone.feeMint}).slice(0,900):undefined;
 if(reason)for(const key of ['JUPITER_API_KEY','ZEROX_API_KEY','OKX_API_KEY','OKX_SECRET_KEY','OKX_API_PASSPHRASE'])if(process.env[key])reason=reason.replaceAll(process.env[key],'[redacted]');
 diagnostics.push({reason,provider,path:new URL(url).pathname,status:response.status,code:clone.code??clone.errorCode??clone.error?.code,hasTransaction:Boolean(clone.transaction||clone.data?.[0]?.tx),referralMatched:provider==='Jupiter'?clone.referralAccount===process.env.JUPITER_REFERRAL_ACCOUNT:undefined,feeBps:provider==='Jupiter'?clone.feeBps:undefined});
 return response;
};
const router=createSpotRouter({fetcher});
for(const input of [
 {chain:'56',from:'0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee',to:'0x55d398326f99059ff775485246999027b3197955',amount:'10000000000000000',wallet:process.env.MOPAO_BSC_FEE_RECIPIENT,slippage:'1'},
 {chain:'501',from:'So11111111111111111111111111111111111111112',to:'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v',amount:'100000000',wallet:process.env.MOPAO_SOLANA_FEE_RECIPIENT,slippage:'1'},
]){
 try{const q=await router.quote(input);console.log(JSON.stringify({chain:input.chain,provider:q.provider,feePercent:q.feePercent,compared:q.compared.map(x=>x.provider),unavailable:q.unavailableProviders,execution:q.execution}));}
 catch(error){console.log(JSON.stringify({chain:input.chain,error:error.message}));}
}
console.log(JSON.stringify({diagnostics}));

// Reported LP-holder shares are not a guarantee about every pool for a token.
export function liquidityReport(data,now=Date.now()){
 const holders=data?.lp_holders;
 if(!Array.isArray(holders)||!holders.length||holders.some(h=>Array.isArray(h.NFT_list)&&h.NFT_list.length))return {burnedPercent:null,lockedPercent:null,scope:'reported_lp_holders'};
 let burned=0,locked=0;
 for(const h of holders){
  const share=Number(h.percent);if(h.percent==null||!Number.isFinite(share)||share<0||share>1)continue;
  const burn=/^burn address$/i.test(String(h.tag||''))||['0x0000000000000000000000000000000000000000','0x000000000000000000000000000000000000dead'].includes(String(h.address||'').toLowerCase());
  if(burn){burned+=share;continue;}
  if(![true,1,'1'].includes(h.is_locked))continue;
  if(Array.isArray(h.locked_detail)&&h.locked_detail.length){
   const balance=Number(h.balance);if(!Number.isFinite(balance)||balance<=0)continue;
   const active=h.locked_detail.filter(d=>Number(d.end_time)*1000>now).reduce((sum,d)=>sum+Math.max(0,Number(d.amount)||0),0);
   locked+=share*Math.min(1,active/balance);
  }else locked+=share;
 }
 return {burnedPercent:Math.min(100,burned*100),lockedPercent:Math.min(100,locked*100),scope:'reported_lp_holders'};
}

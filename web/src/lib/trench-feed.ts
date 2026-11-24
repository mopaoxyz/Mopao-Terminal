type FeedToken={chainIndex?:string;launchUnknown?:boolean;createdTimestamp?:string;migratedEndTimestamp?:string;bondingPercent?:string;market?:{marketCapUsd?:string;volumeUsd1h?:string;buyTxCount1h?:string;sellTxCount1h?:string;txCount1h?:string}};
// One rule set for every network (and for any mix of networks), like Axiom / GMGN / BasedBot:
//  New          = launches, newest first.
//  Final Stretch = curves still trading toward completion: launched within the last 2 days (token age, like BasedBot), with a market and a
//                  trade (no published %: market cap >= $8K), highest bonding first (curves without a published % follow, by market cap). With several
//                  networks selected the networks take turns, so one chain with long lists can't push the others out.
//  Graduated    = real migrations of tokens up to 5 days old (token age; newer graduations push older ones down),
//                  most recent migration first. Rows without a migration time sort by launch time among them.
const ms=(v?:string)=>{const n=Number(v);return n>0&&n<1e12?n*1000:n;};
const STRETCH_MAX_AGE=2*86400000, GRADUATED_MAX_AGE=5*86400000;
const traded=(t:FeedToken)=>Number(t.market?.volumeUsd1h)>0||Number(t.market?.txCount1h)>0||Number(t.market?.buyTxCount1h)>0||Number(t.market?.sellTxCount1h)>0;
const stretchOrder=(a:FeedToken,b:FeedToken)=>{
 const ba=Number(a.bondingPercent),bb=Number(b.bondingPercent),ka=Number.isFinite(ba)&&a.bondingPercent!=null,kb=Number.isFinite(bb)&&b.bondingPercent!=null;
 if(ka!==kb)return ka?-1:1;
 return (ka?bb-ba:0)||Number(b.market?.marketCapUsd||0)-Number(a.market?.marketCapUsd||0);
};
/** Round-robin across networks, each network in its own order. */
function interleave<T extends FeedToken>(rows:T[]):T[]{
 const groups=new Map<string,T[]>();for(const t of rows){const k=t.chainIndex||'';(groups.get(k)??groups.set(k,[]).get(k)!).push(t);}
 if(groups.size<2)return rows;
 const lists=[...groups.values()],out:T[]=[];
 for(let i=0;out.length<rows.length;i++)for(const l of lists)if(i<l.length)out.push(l[i]);
 return out;
}
// Quiet chains (Base / Ethereum / Robinhood see a few migrations a day): when a chain has fewer than MIN_PER_CHAIN cards
// in a column, it is topped up with that chain's older real rows (Final Stretch up to 7 days, Graduated up to 30 days),
// listed after the regular ones. Busy chains (Solana, BNB) never need it.
const MIN_PER_CHAIN=12, STRETCH_FILL_AGE=7*86400000, GRADUATED_FILL_AGE=30*86400000;
function topUp<T extends FeedToken>(rows:T[],candidates:T[],order:(a:T,b:T)=>number):T[]{
 const count=new Map<string,number>();for(const t of rows)count.set(t.chainIndex||'',(count.get(t.chainIndex||'')||0)+1);
 const have=new Set(rows),extra:T[]=[];
 for(const t of [...candidates].sort(order)){const c=t.chainIndex||'';if(have.has(t)||(count.get(c)||0)>=MIN_PER_CHAIN)continue;count.set(c,(count.get(c)||0)+1);extra.push(t);}
 return [...rows,...extra];
}
export function prepareTrenchFeed<T extends FeedToken>(tokens:T[],stage:string,now=Date.now()):T[]{
 if(stage==="MIGRATING"){
  const eligible=(t:T,maxAge:number)=>{
   const created=ms(t.createdTimestamp),age=created>0?now-created:NaN;
   if(Number(t.bondingPercent)>=100)return false;
   if(age>maxAge)return false; // months-old curves that never finished are not a final stretch
   // A curve with no published % qualifies by size: launch-sized caps (~$3-5K) are not a final stretch.
   const mc=Number(t.market?.marketCapUsd)||0,known=t.bondingPercent!=null&&Number.isFinite(Number(t.bondingPercent));
   if(!known&&mc<8000)return false;
   return mc>0||traded(t)||(known&&age<10*60000); // a curve launched minutes ago may not be priced yet
  };
  const rows=tokens.filter(t=>eligible(t,STRETCH_MAX_AGE)).sort(stretchOrder);
  return interleave<T>(topUp<T>(rows,tokens.filter(t=>eligible(t,STRETCH_FILL_AGE)),stretchOrder));
 }
 if(stage==="MIGRATED"){
  const eligible=(t:T,maxAge:number)=>{
   const cap=Number(t.market?.marketCapUsd);if(!(Number.isFinite(cap)&&cap>=1000))return false; // dust valuations
   const mig=ms(t.migratedEndTimestamp),born=ms(t.createdTimestamp);
   // Launched straight into a DEX pool (Flap tax tokens, direct listings): not a curve that graduated.
   if(mig>0&&born>0&&!t.launchUnknown&&mig-born<120000)return false;
   // Token age limit (5 days, like BasedBot keeps a quiet chain's Graduated column filled); unknown age needs a migration time.
   if(born>0)return now-born<=maxAge;
   return mig>0&&now-mig<=maxAge;
  };
  // Most recent graduation first, across every selected network. A row whose graduation wasn't observed (it graduated
  // before the feed watched it) sorts by its launch time instead — it can't have graduated before launching — so it
  // sits among graduations of that age instead of below all of them. Its card still shows no graduation time.
  const when=(t:T)=>ms(t.migratedEndTimestamp)||ms(t.createdTimestamp)||0;
  const order=(a:T,b:T)=>when(b)-when(a)||ms(b.createdTimestamp)-ms(a.createdTimestamp);
  const rows=tokens.filter(t=>eligible(t,GRADUATED_MAX_AGE)).sort(order);
  return topUp(rows,tokens.filter(t=>eligible(t,GRADUATED_FILL_AGE)),order);
 }
 return [...tokens].sort((a,b)=>ms(b.createdTimestamp)-ms(a.createdTimestamp));
}

import {useEffect,useState,type RefObject} from 'react';
import {useQuery} from '@tanstack/react-query';
import {createSeriesMarkers,LineStyle,type IChartApi,type ISeriesApi,type MouseEventParams,type UTCTimestamp} from 'lightweight-charts';
import {useMopaoWallet} from '../lib/mopao-wallet';
import {averageEntry,candleIndex,type MyTrade} from '../lib/my-trades';
import {compactNumber,number} from './TerminalData';

const BUY='#1c9a55',SELL='#d6453f';

/** B / S dots on the candles the wallet traded in, an average entry line, and the trades of the hovered candle. */
export function ChartMyTrades({chain,address,chart,series,candles,multiplier,showCap}:{chain:string;address:string;chart:RefObject<IChartApi|null>;series:RefObject<ISeriesApi<'Candlestick'>|null>;candles:{time:number;close:number}[];multiplier:number;showCap:boolean}){
 const wallet=useMopaoWallet(),owner=chain==='501'?wallet.solAddress:wallet.evmAddress;
 const query=useQuery({queryKey:['my-trades',chain,owner,address],enabled:Boolean(owner),refetchInterval:10000,retry:1,queryFn:async():Promise<MyTrade[]>=>{const r=await fetch('/api/trenches/ledger?'+new URLSearchParams({chain,wallet:owner!,token:address}));if(!r.ok)throw Error('Trades unavailable');return (await r.json()).entries??[];}});
 const trades=query.data??[];
 // Market-cap mode needs the supply multiplier; without it the dollar levels would be drawn at the wrong height.
 const usable=!(showCap&&multiplier===1);
 const times=candles.map(c=>c.time),close=candles.at(-1)?.close;
 const placed=usable?trades.flatMap(trade=>{const i=candleIndex(times,Math.floor(trade.time/1000));return i<0?[]:[{...trade,bar:times[i]}];}):[];
 const entry=usable?averageEntry(trades):null;
 const change=entry!=null&&close!=null?(close/(entry*multiplier)-1)*100:null;
 const signature=JSON.stringify({dots:[...new Map(placed.map(t=>[t.bar+t.side,{time:t.bar,side:t.side}])).values()].sort((a,b)=>a.time-b.time),entry:entry==null?null:entry*multiplier,change:change==null?null:Number(change.toFixed(1))});
 const [hovered,setHovered]=useState<number|null>(null);

 // The chart is created by the parent's effect, which runs after this one on first mount: wait a frame.
 const [ready,setReady]=useState(false);
 useEffect(()=>{const frame=requestAnimationFrame(()=>setReady(true));return()=>cancelAnimationFrame(frame);},[]);

 useEffect(()=>{
  const target=series.current;if(!target)return;
  const {dots,entry:level,change:move}=JSON.parse(signature) as {dots:{time:number;side:'buy'|'sell'}[];entry:number|null;change:number|null};
  const markers=createSeriesMarkers(target,dots.map(d=>({time:d.time as UTCTimestamp,position:d.side==='buy'?'belowBar' as const:'aboveBar' as const,shape:'circle' as const,color:d.side==='buy'?BUY:SELL,text:d.side==='buy'?'B':'S'})));
  const line=level==null?null:target.createPriceLine({price:level,color:'#b7791f',lineWidth:2,lineStyle:LineStyle.Solid,axisLabelVisible:true,title:'Avg Entry'+(move==null?'':' '+(move>=0?'+':'')+move+'%')});
  return()=>{try{markers.detach();if(line)target.removePriceLine(line);}catch{/* chart already disposed */}};
 },[signature,series,ready]);

 useEffect(()=>{
  const current=chart.current;if(!current)return;
  const move=(event:MouseEventParams)=>setHovered(event.time?Number(event.time):null);
  current.subscribeCrosshairMove(move);
  return()=>{try{current.unsubscribeCrosshairMove(move);}catch{/* chart already disposed */}};
 },[chart,ready]);

 const here=placed.filter(t=>t.bar===hovered);
 if(!here.length)return null;
 return <div className="chart-my-trades" role="status">{here.slice(-4).map(trade=>{const price=trade.usd!=null&&trade.amount>0?trade.usd/trade.amount:null;return <p key={trade.tx+trade.side}><b className={trade.side}>{trade.side==='buy'?'Bought':'Sold'}</b> {compactNumber(trade.amount)}{price!=null&&<> at {number(price,true)}</>}{price!=null&&showCap&&<> · MC {compactNumber(price*multiplier,true)}</>}{trade.usd!=null&&<> · {number(trade.usd,true)}</>}</p>;})}{here.length>4&&<p>+{here.length-4} more</p>}</div>;
}

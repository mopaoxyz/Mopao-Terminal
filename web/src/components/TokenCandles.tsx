import { useMemo, useState } from 'react';

import { useQuery } from '@tanstack/react-query';

import { useEChart } from '../lib/chart';

export function TokenCandles({chain,address}:{chain:string;address:string}){

 const[bar,setBar]=useState('1m');

 const query=useQuery({queryKey:['token-candles',chain,address,bar],queryFn:async()=>{const r=await fetch(`/api/trenches/candles?chain=${chain}&address=${encodeURIComponent(address)}&bar=${bar}`);if(!r.ok)throw Error('Chart unavailable');return (await r.json()).candles as string[][];},refetchInterval:15000,retry:8,retryDelay:1500});

 const option=useMemo(()=>query.data?.length?{animation:false,grid:{left:12,right:52,top:20,bottom:44,containLabel:true},tooltip:{trigger:'axis',backgroundColor:'#e4edf7',borderColor:'#a2b8cd',textStyle:{color:'#29435c',fontSize:11}},xAxis:{type:'category',data:query.data.map(c=>new Date(Number(c[0])).toLocaleTimeString([],{hour:'2-digit',minute:'2-digit'})),axisLine:{lineStyle:{color:'#8ba4bc'}},axisLabel:{color:'#627c93',fontSize:10}},yAxis:{scale:true,position:'right',splitLine:{lineStyle:{color:'rgba(90,120,150,.12)'}},axisLabel:{color:'#627c93',fontSize:10}},dataZoom:[{type:'inside',start:20,end:100}],series:[{type:'candlestick',data:query.data.map(c=>[Number(c[1]),Number(c[4]),Number(c[3]),Number(c[2])]),itemStyle:{color:'#269d86',color0:'#ce6371',borderColor:'#269d86',borderColor0:'#ce6371'}}]}:null,[query.data]);

 const ref=useEChart(option);

 return <div className="trade-chart"><div className="trade-chart-toolbar"><strong>Price (USD)</strong><div>{['1m','5m','15m','1H'].map(v=><button key={v} aria-pressed={bar===v} onClick={()=>setBar(v)}>{v}</button>)}</div></div>{query.isLoading?<p className="trade-chart-empty">Loading chart…</p>:query.isError?<div className="trade-chart-empty">Chart history unavailable.<button onClick={()=>void query.refetch()}>Retry</button></div>:!query.data?.length?<p className="trade-chart-empty">No candles available yet.</p>:<div ref={ref} className="terminal-candle-canvas"/>}</div>;

}


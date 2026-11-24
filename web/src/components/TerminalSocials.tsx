import { useQuery } from '@tanstack/react-query';
import { Globe, ExternalLink } from 'lucide-react';
type Social={website?:string;x?:string;telegram?:string};
const safe=(v?:string)=>{try{const u=new URL(v||'');return ['https:','http:'].includes(u.protocol)?u.href:null;}catch{return null;}};
export function TerminalSocials({chain,address}:{chain:string;address:string}){
 const q=useQuery({queryKey:['token-socials',chain,address],queryFn:async()=>{const r=await fetch(`/api/trenches/socials?chain=${chain}&address=${encodeURIComponent(address)}`);if(!r.ok)throw Error();return r.json() as Promise<Social>;},staleTime:120000,retry:1});
 return <span className="terminal-socials">{([['Website',q.data?.website],['X',q.data?.x],['Telegram',q.data?.telegram]] as const).map(([name,url])=>safe(url)?<a key={name} aria-label={name} title={name} href={safe(url)!} target="_blank" rel="noopener noreferrer">{name==='Website'?<Globe size={13}/>:<img src={name==='X'?'/socials/x.svg':'/socials/telegram.svg'} alt=""/>}</a>:<span key={name} className="is-unavailable" title={`${name} not provided`} aria-label={`${name} not provided`}>{name==='Website'?<Globe size={13}/>:<img src={name==='X'?'/socials/x.svg':'/socials/telegram.svg'} alt=""/>}</span>)}<a title="Token explorer" aria-label="Token explorer" href={chain==='501'?`https://solscan.io/token/${address}`:`https://bscscan.com/token/${address}`} target="_blank" rel="noopener noreferrer"><ExternalLink size={12}/></a></span>;
}

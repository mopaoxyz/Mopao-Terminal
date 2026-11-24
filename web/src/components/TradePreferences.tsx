import { TradePhoneDialog, usePhoneTradeLayout } from './TradePhoneDialog';
import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {chainMeta} from '../lib/chains';
import { Pencil, Settings2, X, RotateCcw, Volume2, VolumeX } from 'lucide-react';
import { tradeSoundEnabled } from '../lib/trade-feedback';
import { subscribeSound } from '../lib/trade-sounds';
import { SoundSettings } from './SoundSettings';
type Profile={amounts:string[];buySlippage:string;sellSlippage:string;priority:string;impact:string};
const defaults=(sol:boolean):Profile[]=>Array.from({length:3},()=>({amounts:sol?['0.1','0.5','1','2']:['0.01','0.05','0.1','0.5'],buySlippage:'1',sellSlippage:'1',priority:'0.000005',impact:'10'}));
export function useTradePreferences(chain:string){
 const[profiles,setProfiles]=useState<Profile[]>(()=>{try{const saved=JSON.parse(localStorage.getItem('mopao-trade-profiles-'+chain)||'null');if(Array.isArray(saved)&&saved.length===3&&saved.every(p=>Array.isArray(p.amounts)&&p.amounts.length===4))return saved;}catch{}return defaults(chain==='501');});
 const[selected,setSelected]=useState(0);const[editing,setEditing]=useState(false);
 useEffect(()=>{try{const saved=JSON.parse(localStorage.getItem('mopao-trade-profiles-'+chain)||'null');setProfiles(Array.isArray(saved)&&saved.length===3&&saved.every(p=>Array.isArray(p.amounts)&&p.amounts.length===4)?saved:defaults(chain==='501'));}catch{setProfiles(defaults(chain==='501'));}setSelected(0);},[chain]);
 function update(p:Profile){const next=profiles.map((v,i)=>i===selected?p:v);setProfiles(next);localStorage.setItem('mopao-trade-profiles-'+chain,JSON.stringify(next));}
 return {profile:profiles[selected],selected,select:setSelected,editing,setEditing,update,reset:()=>update(defaults(chain==='501')[selected])};
}
export type Preferences=ReturnType<typeof useTradePreferences>;
export function TradePresets({prefs,busy}:{prefs:Preferences;busy:boolean}){return <div className="trade-profile-tabs">{[0,1,2].map(i=><button key={i} disabled={busy} aria-pressed={prefs.selected===i} onClick={()=>prefs.select(i)}>P{i+1}</button>)}<SoundToggle/><button disabled={busy} aria-label="Edit trading preset" onClick={()=>prefs.setEditing(!prefs.editing)}><Settings2 size={13}/></button></div>;}
/** Speaker button: opens the shared sound picker (library, volume, test).
 * The panel is portalled to <body> with fixed positioning: the order column is its own stacking context and
 * the chart canvas next to it would otherwise paint over the panel. */
function SoundToggle(){
 const phone = usePhoneTradeLayout();
 const[open,setOpen]=useState(false);const[,force]=useState(0);useEffect(()=>subscribeSound(()=>force(n=>n+1)),[]);const on=tradeSoundEnabled();
 const button=useRef<HTMLButtonElement>(null),panel=useRef<HTMLDivElement>(null);const[pos,setPos]=useState<{top:number;right:number}|null>(null);
 useEffect(()=>{if(!open||phone)return;const place=()=>{const r=button.current?.getBoundingClientRect();if(r)setPos({top:r.bottom+6,right:Math.max(8,window.innerWidth-r.right)});};place();
  const close=(e:PointerEvent)=>{const t=e.target as Node;if(!panel.current?.contains(t)&&!button.current?.contains(t))setOpen(false);};const key=(e:KeyboardEvent)=>{if(e.key==='Escape')setOpen(false);};
  window.addEventListener('resize',place);window.addEventListener('scroll',place,true);document.addEventListener('pointerdown',close);document.addEventListener('keydown',key);
  return()=>{window.removeEventListener('resize',place);window.removeEventListener('scroll',place,true);document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',key);};},[open,phone]);
 return <span className="trade-sound-menu">
  <button ref={button} className={'trade-sound-toggle'+(on?'':' is-off')} aria-label="Trade sound settings" title="Trade sound" aria-haspopup={phone ? "dialog" : undefined} aria-expanded={open} onClick={()=>setOpen(!open)}>{on?<Volume2 size={13}/>:<VolumeX size={13}/>}</button>
  {open && (phone ? <TradePhoneDialog title="Trade sound" onClose={()=>setOpen(false)}><SoundSettings/></TradePhoneDialog> : pos && createPortal(<div ref={panel} className="trade-sound-options" style={{position:'fixed',top:pos.top,right:pos.right}}><SoundSettings/></div>,document.body))}
 </span>;
}
export function AmountPresets({chain,asset,busy,onAmount}:{prefs:Preferences;asset?:string;chain:string;busy:boolean;onAmount:(v:string)=>void}){
 const fallback=asset&&asset!==chainMeta(chain).native?['10','25','50','100']:chainMeta(chain).presets;
 const [values,setValues]=useState(fallback);const [draft,setDraft]=useState(fallback);const [edit,setEdit]=useState(false);const [error,setError]=useState('');
 useEffect(()=>{try{const v=JSON.parse(localStorage.getItem('mopao-quick-amounts-'+chain+(asset?'-'+asset:''))||'null');setValues(Array.isArray(v)&&v.length===4?v:fallback);}catch{setValues(fallback);}setEdit(false);},[chain]);
 function save(){if(draft.some(v=>!Number.isFinite(Number(v))||Number(v)<=0)){setError('Enter positive amounts.');return;}setValues(draft);localStorage.setItem('mopao-quick-amounts-'+chain+(asset?'-'+asset:''),JSON.stringify(draft));setEdit(false);setError('');}
 return <><div className={`terminal-amount-presets ${edit?'is-editing':''}`}>{edit?draft.map((v,i)=><input disabled={busy} key={i} aria-label={`Quick amount ${i+1}`} inputMode="decimal" value={v} onChange={e=>setDraft(draft.map((x,j)=>j===i?e.target.value:x))} onKeyDown={e=>{if(e.key==='Enter')save();if(e.key==='Escape')setEdit(false);}}/>):values.map((v,i)=><button key={i} disabled={busy} onClick={()=>onAmount(v)}>{v}<small>{asset??chainMeta(chain).native}</small></button>)}<button disabled={busy} title={edit?'Save quick amounts':'Edit quick amounts'} aria-label={edit?'Save quick amounts':'Edit quick amounts'} onClick={()=>{if(edit)save();else{setDraft([...values]);setEdit(true);}}}>{edit?'✓':<Pencil size={11}/>}</button></div>{error&&<p className="trade-error" role="alert">{error}</p>}</>;
}
export function PresetEditor({prefs,sol,busy}:{prefs:Preferences;sol:boolean;busy:boolean}){
 const phone = usePhoneTradeLayout();
 const[draft,setDraft]=useState(prefs.profile);const[error,setError]=useState('');
 useEffect(()=>{setDraft(prefs.profile);setError('');},[prefs.profile,prefs.editing]);
 if(!prefs.editing||busy)return null;
 const editor = <div className="trade-preset-editor">{!phone&&<header><strong>Edit preset P{prefs.selected+1}</strong><button aria-label="Close preset editor" onClick={()=>prefs.setEditing(false)}><X size={14}/></button></header>}<form onSubmit={e=>{e.preventDefault();if(draft.amounts.some(v=>!Number.isFinite(Number(v))||Number(v)<=0)||[draft.buySlippage,draft.sellSlippage].some(v=>v!=="auto"&&(!Number.isFinite(Number(v))||Number(v)<=0||Number(v)>15))||!Number.isFinite(Number(draft.priority))||Number(draft.priority)<0||Number(draft.priority)>0.1||!Number.isFinite(Number(draft.impact))||Number(draft.impact)<=0||Number(draft.impact)>50){setError('Check amounts and percentage limits.');return;}prefs.update(draft);prefs.setEditing(false);}}>{[['Buy slippage','buySlippage','%'],['Sell slippage','sellSlippage','%'],...(sol?[['Priority fee','priority','SOL']]:[]),...(!sol?[['Max price impact','impact','%']]:[])].map(([label,key,unit])=><label className="trade-setting-row" key={key}>{label}<div><input aria-label={label} inputMode="decimal" value={draft[key as keyof Profile] as string} onChange={e=>setDraft({...draft,[key]:e.target.value})}/><small>{unit}</small></div></label>)}<p>Slippage: auto or 0–15%. {sol?'Priority fee is added to the network fee.':'Network gas is estimated by your wallet.'}</p>{error&&<p role="alert" className="trade-error">{error}</p>}<footer><button type="button" onClick={()=>{prefs.reset();setDraft({...defaults(sol)[prefs.selected]});}}><RotateCcw size={11}/> Reset</button><button type="submit">Save preset</button></footer></form></div>;
 return phone ? <TradePhoneDialog title={`Edit preset P${prefs.selected+1}`} onClose={()=>prefs.setEditing(false)}>{editor}</TradePhoneDialog> : editor;
}

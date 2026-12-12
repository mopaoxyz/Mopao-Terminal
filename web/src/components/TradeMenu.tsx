import { useEffect, useRef } from "react";
import { PERPS_PREVIEW, STOCKS_ENABLED } from '../lib/site';
import { NavLink, useLocation } from "react-router-dom";
import { ArrowLeftRight, CandlestickChart, ChartNoAxesCombined, ChevronDown , Landmark, TrendingUp} from "lucide-react";
import './trade-menu.css';

type Variant = "side" | "top" | "bottom" | "mobile";

export function TradeMenu({ variant, collapsed = false }: { variant: Variant; collapsed?: boolean }) {
  const details = useRef<HTMLDetailsElement>(null);
  const location = useLocation();
  useEffect(()=>{const close=(e:PointerEvent)=>{if(variant==='side'&&!collapsed)return;if(details.current&&!details.current.contains(e.target as Node))details.current.open=false;};const esc=(e:KeyboardEvent)=>{if(e.key==='Escape'&&details.current)details.current.open=false;};document.addEventListener('pointerdown',close);document.addEventListener('keydown',esc);return()=>{document.removeEventListener('pointerdown',close);document.removeEventListener('keydown',esc);};},[variant,collapsed]);
  const active = location.pathname === "/spot" || location.pathname === "/perps" || location.pathname === "/swap" || location.pathname === "/stocks" || location.pathname.startsWith("/trade/spot/");
  const inline = variant === 'side' && !collapsed;
  useEffect(()=>{if(details.current)details.current.open=inline&&active;},[inline,active,location.pathname]);
  const closeMenu=()=>{if(details.current&&!inline)details.current.open=false;};
  return <details ref={details} className={`trade-nav-menu trade-nav-${variant}${collapsed ? " is-collapsed" : ""}`}>
    <summary aria-label="Trade" className={active ? "is-active" : ""}>
      <CandlestickChart size={variant === "mobile" || variant === "bottom" ? 20 : 18} strokeWidth={1.75}/>
      <span>Trade</span><ChevronDown className="trade-nav-chevron" size={variant === "mobile" || variant === "bottom" ? 12 : 14}/>
    </summary>
    <div className="trade-nav-flyout" role="menu" aria-label="Trade pages">
      <NavLink role="menuitem" to="/spot" onClick={closeMenu}><ChartNoAxesCombined size={14}/>Spot</NavLink>
      {PERPS_PREVIEW && <NavLink role="menuitem" to="/perps" onClick={closeMenu}><TrendingUp size={14}/>Perps</NavLink>}
      {STOCKS_ENABLED && <NavLink role="menuitem" to="/stocks" onClick={closeMenu}><Landmark size={14}/>Stocks</NavLink>}
      <NavLink role="menuitem" to="/swap" onClick={closeMenu}><ArrowLeftRight size={14}/>Swap</NavLink>
    </div>
  </details>;
}

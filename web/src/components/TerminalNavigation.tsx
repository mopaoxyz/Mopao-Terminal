import {Link,NavLink,useLocation} from "react-router-dom";
import {LayoutGrid,Flame,Wallet,MessageSquareText,ChartCandlestick,ArrowLeftRight,Coins,TrendingUp} from "lucide-react";
import {PERPS_PREVIEW,STAKING_PREVIEW} from "../lib/site";
import {useLanguage} from "../lib/language";
import {TradeMenu} from "./TradeMenu";
import {ThemeToggle} from "./ThemeToggle";
const links=[{to:'/',label:'Home',icon:LayoutGrid,end:true},{to:'/trenches',label:'Trenches',icon:Flame},{to:'/portfolio',label:'Portfolio',icon:Wallet},{to:'/analyst',label:'Mopao AI',icon:MessageSquareText},...(STAKING_PREVIEW?[{to:'/staking',label:'Staking',icon:Coins}]:[])];
const phoneLinks = [
  ...links.slice(0, 2),
  {to:"/spot",label:"Spot",icon:ChartCandlestick},
  ...(PERPS_PREVIEW ? [{to:"/perps",label:"Perps",icon:TrendingUp}] : []),
  {to:"/swap",label:"Swap",icon:ArrowLeftRight},
  ...links.slice(2),
];

export function TerminalNavigation() {
  const {t} = useLanguage();
  const {pathname} = useLocation();
  const phoneSection = pathname === "/stocks" || pathname.startsWith("/trade/spot/") ? "/spot"
    : pathname.startsWith("/trade/") ? "/trenches" : pathname;
  const renderLink = (item: typeof phoneLinks[number], size: number) => (
    <NavLink key={item.to} to={item.to} end={"end" in item ? item.end : undefined} aria-label={t(item.label)}>
      <item.icon size={size} strokeWidth={1.75}/>
      <span>{t(item.label)}</span>
    </NavLink>
  );
  return <>
    <nav className="terminal-bottom-nav mopao-shared-navigation" aria-label="Terminal navigation">
      <div className="terminal-bottom-links">
        {links.slice(0, 2).map(item => renderLink(item, 13))}
        <TradeMenu variant="bottom"/>
        {links.slice(2).map(item => renderLink(item, 13))}
        <ThemeToggle compact className="mopao-theme-toggle--nav"/>
      </div>
    </nav>
    <nav className="mopao-phone-nav" aria-label="Mobile terminal navigation">
      {phoneLinks.map(item => (
        <Link key={item.to} to={item.to} aria-current={phoneSection === item.to.split("?")[0] ? "page" : undefined}>
          <item.icon size={20} strokeWidth={1.75}/>
          <span>{t(item.label)}</span>
        </Link>
      ))}
    </nav>
  </>;
}

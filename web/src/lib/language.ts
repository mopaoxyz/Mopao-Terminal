import {useSyncExternalStore} from "react";
import {dict, templates} from "./i18n-dict";
export const languages=[['en','English'],['zh','简体中文'],['ja','日本語'],['ru','Русский'],['tr','Türkçe'],['vi','Tiếng Việt'],['id','Bahasa Indonesia']] as const;
export type Language=typeof languages[number][0];
const key="mopao.language",event="mopao-language";
export function getLanguage():Language{try{const value=localStorage.getItem(key);return languages.some(([id])=>id===value)?value as Language:'en';}catch{return 'en';}}
export function setLanguage(value:Language){try{localStorage.setItem(key,value);}catch{}document.documentElement.lang=value==='zh'?'zh-Hans':value;window.dispatchEvent(new Event(event));}
const entries:Record<string,string[]>={
'Home':['首页','ホーム','Главная','Ana Sayfa','Trang chủ','Beranda'],
'Trenches':['新币','新着トークン','Новые токены','Yeni Tokenlar','Token mới','Token Baru'],
'Spot':['现货','現物','Спот','Spot','Giao ngay','Spot'],
'Portfolio':['资产','ポートフォリオ','Портфель','Portföy','Danh mục','Portofolio'],
'Mopao AI':['Mopao AI','Mopao AI','Mopao AI','Mopao AI','Mopao AI','Mopao AI'],
'Alerts':['通知','通知','Уведомления','Bildirimler','Thông báo','Notifikasi'],
'New Listing':['新上线','新規上場','Новый листинг','Yeni Listeleme','Niêm yết mới','Listing Baru'],
'Dex Paid':['DEX 已付费','DEX 支払済み','DEX оплачен','DEX Ödendi','DEX đã trả phí','Dex Paid'],
'View Token':['查看代币','トークンを表示','Открыть токен','Tokenı Gör','Xem token','Lihat Token'],
'Market Pulse':['市场动态','市場動向','Обзор рынка','Piyasa Nabzı','Nhịp thị trường','Aktivitas Pasar'],
'All Networks':['全部网络','全ネットワーク','Все сети','Tüm Ağlar','Tất cả mạng','Semua Jaringan'],
'On-Chain Activity':['链上活动','オンチェーン動向','Активность сети','Zincir Üstü Aktivite','Hoạt động on-chain','Aktivitas On-Chain'],
'Network Breakdown':['网络分布','ネットワーク内訳','Распределение сетей','Ağ Dağılımı','Phân bổ mạng','Rincian Jaringan'],
'Hot Markets':['热门市场','注目市場','Горячие рынки','Popüler Piyasalar','Thị trường sôi động','Pasar Aktif'],
'Recently Added':['最近添加','最近追加','Недавно добавлены','Yeni Eklenenler','Mới thêm','Baru Ditambahkan'],
'View All':['查看全部','すべて表示','Показать все','Tümünü Gör','Xem tất cả','Lihat Semua'],
'Market Intelligence':['市场洞察','市場分析','Аналитика рынка','Piyasa Analizi','Phân tích thị trường','Analisis Pasar'],
'Mopao Signals':['Mopao 信号','Mopao シグナル','Сигналы Mopao','Mopao Sinyalleri','Tín hiệu Mopao','Sinyal Mopao'],
'Market Moves':['市场异动','市場の変動','Движения рынка','Piyasa Hareketleri','Biến động thị trường','Pergerakan Pasar'],
'Launchpad':['发行平台','ローンチパッド','Лаунчпад','Launchpad','Bệ phóng','Launchpad'],
'New':['新币','新規','Новые','Yeni','Mới','Baru'],
'Graduating':['即将迁移','移行間近','Перед миграцией','Geçiş Yaklaşıyor','Sắp chuyển sàn','Mendekati Migrasi'],
'Graduated':['已迁移','移行済み','После миграции','Geçiş Tamamlandı','Đã chuyển sàn','Sudah Migrasi'],
'Filters':['筛选','フィルター','Фильтры','Filtreler','Bộ lọc','Filter'],
'Protocols':['协议','プロトコル','Протоколы','Protokoller','Giao thức','Protokol'],
'Audit':['审计','監査','Аудит','Denetim','Kiểm tra','Audit'],
'Socials':['社交','ソーシャル','Соцсети','Sosyal','Mạng xã hội','Sosial'],
'Buy':['买入','購入','Купить','Al','Mua','Beli'],
'Sell':['卖出','売却','Продать','Sat','Bán','Jual'],
'Balance':['余额','残高','Баланс','Bakiye','Số dư','Saldo'],
'Deposit':['充值','入金','Пополнить','Yatır','Nạp','Deposit'],
'Withdraw':['提现','出金','Вывести','Çek','Rút','Tarik'],
'Open Position':['持仓','保有ポジション','Открытые позиции','Açık Pozisyonlar','Vị thế mở','Posisi Terbuka'],
'Closed Position':['已平仓','決済済み','Закрытые позиции','Kapalı Pozisyonlar','Vị thế đã đóng','Posisi Ditutup'],
'All Markets':['全部市场','全市場','Все рынки','Tüm Piyasalar','Tất cả thị trường','Semua Pasar'],
'Hot':['热门','注目','Популярные','Popüler','Sôi động','Aktif'],
'Gainers':['涨幅榜','上昇銘柄','Лидеры роста','Yükselenler','Tăng giá','Naik Terbesar'],
'Losers':['跌幅榜','下落銘柄','Лидеры падения','Düşenler','Giảm giá','Turun Terbesar'],
'Watchlist':['自选','ウォッチリスト','Избранное','İzleme Listesi','Danh sách theo dõi','Pantauan'],
'Asset':['资产','資産','Актив','Varlık','Tài sản','Aset'],
'Market Cap':['市值','時価総額','Капитализация','Piyasa Değeri','Vốn hóa','Kapitalisasi Pasar'],
'Price':['价格','価格','Цена','Fiyat','Giá','Harga'],
'Liquidity':['流动性','流動性','Ликвидность','Likidite','Thanh khoản','Likuiditas'],
'Amount':['数量','数量','Сумма','Miktar','Số lượng','Jumlah'],
'Market':['市价','成行','Рыночный','Piyasa','Thị trường','Pasar'],
'Limit':['限价','指値','Лимитный','Limit','Giới hạn','Limit'],
'Trades':['交易','取引','Сделки','İşlemler','Giao dịch','Transaksi'],
'Holders':['持有人','保有者','Держатели','Sahipler','Người nắm giữ','Holder']
};
function subscribe(fn:()=>void){window.addEventListener(event,fn);window.addEventListener('storage',fn);return()=>{window.removeEventListener(event,fn);window.removeEventListener('storage',fn);};}
export function useLanguage(){const language=useSyncExternalStore(subscribe,getLanguage,()=> 'en' as Language);const index=['zh','ja','ru','tr','vi','id'].indexOf(language);return {language,t:(text:string)=>index<0?text:entries[text]?.[index]||text};}

export function translate(text:string){const index=["zh","ja","ru","tr","vi","id"].indexOf(getLanguage());return index<0?text:entries[text]?.[index]||(dict as Record<string,string[]>)[text]?.[index]||text;}

/** One UI string in the current language: exact dictionary entry, else a known pattern with a translated label
 *  ("Total holders: 12", "Trade PEPE", "Open on Pump.fun"...), else the text unchanged. Values (names, numbers) stay. */
const LABELED=/^(Total holders|Dev|Top 10|Snipers|Bundlers|Insiders|DEX paid|Balance|Available|Source network|Destination network|Current|Network fee|Mopao fee)(:\s*)(.*)$/;
const PREFIXED=/^(Trade|Buy|Sell|Open on|Launched|Pay from|Receive in|Timeframe|Mopao Signal ·|Sell amount ·|Insufficient|Sound for)\s+(.+)$/;
export function translateText(text:string):string{
 const index=["zh","ja","ru","tr","vi","id"].indexOf(getLanguage());
 if(index<0)return text;
 const word=(w:string)=>entries[w]?.[index]||(dict as Record<string,string[]>)[w]?.[index]||'';
 const exact=word(text);if(exact)return exact;
 let m=LABELED.exec(text);if(m){const label=word(m[1]);if(label){const value=word(m[3])||m[3];return label+m[2]+value;}}
 m=PREFIXED.exec(text);if(m){const head=m[1]==='Open on'||m[1]==='Launched'||m[1]==='Timeframe'||m[1]==='Sound for'?m[1]:m[1].replace(/ ·$/,'');const label=word(head)||(head==='Pay from'?word('Pay With'):head==='Receive in'?word('Receive'):head==='Mopao Signal'?'Mopao Signal':head==='Sound for'?word('Sound'):'');if(label)return label+(m[1].endsWith('·')?' · ':' ')+(word(m[2])||m[2]);}
 for(const [re,forms] of templates){const t=re.exec(text);if(t)return forms[index].replace(/\$(\d)/g,(_,i)=>t[Number(i)]??'');}
 m=/^(.+) quoted pair$/.exec(text);if(m){const q=word('quoted pair');if(q)return m[1]+' '+q;}
 return text;
}

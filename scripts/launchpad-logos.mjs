// Launchpad / DEX badge logos for Trenches cards, independent of OKX.
// 1) Logos OKX ever returned are learned and kept on disk (.cache/protocol-logos.json), so they survive quota outages.
// 2) Static fallbacks: DefiLlama protocol icons, plus the app's own files (web/public/launchpads, web/public/dex).
// Names from different sources are normalised first ("Pump Fun", "pumpfun" -> "Pump.fun").
import {readFileSync, writeFileSync, mkdirSync, renameSync} from 'node:fs';
import {join} from 'node:path';

const FILE = join(process.cwd(), '.cache', 'protocol-logos.json');
const llama = slug => `https://icons.llamao.fi/icons/protocols/${slug}?w=48&h=48`;
const ALIASES = {
 'pump fun': 'Pump.fun', pumpfun: 'Pump.fun', 'pump.fun': 'Pump.fun', pumpswap: 'PumpSwap', 'pump swap': 'PumpSwap',
 'raydium launchlab': 'LaunchLab', launchlab: 'LaunchLab', 'raydium launchpad': 'LaunchLab',
 'meteora dbc': 'Meteora DBC', 'meteora dyn v2': 'Meteora DAMM v2', 'meteora damm': 'Meteora DAMM v2', 'meteora damm v2': 'Meteora DAMM v2',
 'four.meme': 'Four.meme', fourmeme: 'Four.meme', 'four meme': 'Four.meme',
 'pancakeswap v2': 'PancakeSwap V2', 'pancakeswap v3': 'PancakeSwap V3', 'pancakeswap infinity clmm': 'PancakeSwap Infinity',
 'uniswap v2': 'Uniswap V2', 'uniswap v3': 'Uniswap V3', 'uniswap v4': 'Uniswap V4', 'bags fm': 'Bags', bags: 'Bags',
 zora: 'Zora', clanker: 'Clanker', bankr: 'Bankr', 'pons v2': 'Pons V2', pons: 'Pons', 'long xyz': 'Long.xyz', 'long.xyz': 'Long.xyz', 'o1 launchpad': 'O1 Launchpad', 'o1 stocks': 'O1 Stocks', lunch: 'Lunch', anoncoin: 'Anoncoin', 'fobo.fun': 'fobo.fun', fobo: 'fobo.fun', 'clank.trade': 'Clank.trade', 'noxa.fun': 'Noxa.Fun', noxafun: 'Noxa.Fun', 'ape.store': 'Ape.store', apestore: 'Ape.store', 'hood.fun': 'Hood.fun', klik: 'Klik', launchproof: 'Pools.trade', 'pools.trade': 'Pools.trade', 'pools.trade instant': 'Pools.trade', 'uniswap pools.trade': 'Pools.trade', realfun: 'RealFun', 'bow.fun': 'Bow.fun', bowfun: 'Bow.fun', 'pons v1': 'Pons', bonk: 'Bonk', 'bonk.fun': 'Bonk', moonshot: 'Moonshot', boop: 'Boop', virtuals: 'Virtuals', flaunch: 'Flaunch', aerodrome: 'Aerodrome', 'raydium cpmm': 'Raydium CPMM', raydium: 'Raydium',
};
// Official logos (Google favicon service, 128px, stored in web/public/launchpads) and the user's own Pons logo.
// These win over provider logos so every badge is crisp and consistent.
const local = slug => `/launchpads/${slug}.png`;
const PREFERRED = {
 'Pump.fun': local('pump-fun'), PumpSwap: local('pumpswap'), LaunchLab: local('launchlab'), 'Four.meme': local('four-meme'), Flap: local('flap'), BSCook: local('bscook'), Mayhem: local('mayhem'),
 'Meteora DBC': local('meteora'), 'Meteora DAMM v2': local('meteora'), Raydium: local('raydium'), 'Raydium CPMM': local('raydium'), Bonk: local('bonk'), Moonshot: local('moonshot'), Boop: local('boop'), Jupiter: local('jupiter'),
 'PancakeSwap V2': local('pancakeswap'), 'PancakeSwap V3': local('pancakeswap'), 'PancakeSwap Infinity': local('pancakeswap'),
 'Uniswap V2': '/dex/uniswap.png', 'Uniswap V3': '/dex/uniswap.png', 'Uniswap V4': '/dex/uniswap.png',
 Zora: local('zora'), Clanker: local('clanker'), Bankr: local('bankr'), Flaunch: local('flaunch'), Aerodrome: local('aerodrome'), Virtuals: local('virtuals'),
 Pons: local('pons'), 'Pons V2': local('pons'), Doppler: local('doppler'), 'Long.xyz': local('long-xyz'), 'O1 Launchpad': local('o1'), 'O1 Stocks': '/launchpads/o1-stocks.svg', 'o1.exchange': local('o1'),
 Qubits: local('qubits'), BaseStonk: local('basestonk'), TheStonks: local('thestonks'), stonx: local('stonx'), Stroid: local('stroid'), Notus: local('notus'), 'feel.cash': local('feelcash'), Occupy: local('occupy'), Trench: '/launchpads/trench.svg', Sender: local('sender'), Stockereum: '/launchpads/stockereum.svg', EtherStreet: '/launchpads/etherstreet.svg', Liquid: null,
 Lunch: local('lunch'), Anoncoin: local('anoncoin'), 'fobo.fun': local('fobo'), 'Clank.trade': local('clank'), 'Ape.store': local('apestore'), 'Hood.fun': local('hoodfun'), Klik: local('klik'), 'Pools.trade': local('poolstrade'), RealFun: local('realfun'), 'Bow.fun': local('bowfun'),
};
const STATIC = {Bags: llama('bags'), DODO: llama('dodo')};
export function canonicalProtocol(name) {
 if (!name) return name;
 const key = String(name).trim().toLowerCase();
 return ALIASES[key] || String(name).trim();
}
let learned = {};
try { learned = JSON.parse(readFileSync(FILE, 'utf8')) || {}; } catch { /* first run */ }
let timer = null;
/** Remember a logo a provider returned for a launchpad (persisted). */
export function learnProtocolLogo(name, logo) {
 const canonical = canonicalProtocol(name);
 if (!canonical || !logo || learned[canonical] === logo) return;
 learned[canonical] = logo;
 clearTimeout(timer);
 timer = setTimeout(() => { try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(FILE + '.tmp', JSON.stringify(learned)); renameSync(FILE + '.tmp', FILE); } catch { /* retried on next learn */ } }, 1000);
}
export const protocolLogo = name => { const c = canonicalProtocol(name); return PREFERRED[c] || learned[c] || STATIC[c] || null; };
/** Card fields: canonical launchpad name + a logo whenever one is known. */
export function decorateProtocol(item) {
 if (!item.protocolName) return item;
 const name = canonicalProtocol(item.protocolName);
 if (item.protocolLogo) learnProtocolLogo(name, item.protocolLogo);
 const logo = PREFERRED[name] || item.protocolLogo || protocolLogo(name);
 return name === item.protocolName && logo === item.protocolLogo ? item : {...item, protocolName: name, protocolLogo: logo};
}

// Rebuilds shared/stock-registry.json from the issuers' own published lists.
// A contract that is not on one of these lists never shows up in Stocks, and never skips the trade risk check.
//   node scripts/build-stock-registry.mjs
import { writeFileSync } from 'node:fs';

// A stock is listed only when at least one of its markets holds this much.
const MIN_LIQUIDITY = 10000;
const DEXSCREENER = { '501': 'solana', '56': 'bsc', '8453': 'base', '1': 'ethereum', '4663': 'robinhood', '99901': 'elysium' };
// Names that read better than the issuers' legal names.
const NAMES = {
  NVDA: 'NVIDIA', GOOGL: 'Alphabet', META: 'Meta', SPCX: 'SpaceX', MSTR: 'Strategy', COIN: 'Coinbase', SPY: 'S&P 500 ETF', QQQ: 'Nasdaq 100 ETF',
  TSM: 'TSMC', BABA: 'Alibaba', SLV: 'Silver ETF', GLD: 'Gold ETF', AMD: 'AMD', CRCL: 'Circle', HOOD: 'Robinhood', ANT: 'Anthropic', STRC: 'Strategy Preferred', CHAD: 'DeFi Development Preferred', TTEQ: 'T. Rowe Price Technology ETF', ARM: 'Arm', IREN: 'IREN', MNST: 'Monster Beverage', RUM: 'Rumble',
};

async function text(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(90000), headers: { 'user-agent': 'stock-registry' } });
  if (!response.ok) throw new Error(`${url} -> ${response.status}`);
  return response.text();
}
const json = async url => JSON.parse(await text(url));
const tidy = name => String(name ?? '').replace(/\s+(Class [A-C]\b.*|Common (Stock|Shares).*|Ordinary Shares.*|American Depositary.*)$/i, '').replace(/\s*[•(].*$/, '').replace(/\s*xStock$/i, '').replace(/[,.]?\s+(Inc|Corp|Corporation|Ltd|plc|Holdings)\.?$/i, '').trim();

const stocks = new Map();
function add(ticker, chain, address, issuer, symbol, name) {
  const key = ticker.toUpperCase();
  // USDE is on one list only and cannot be matched to a listed company, so it is left out.
  if (!/^[A-Z][A-Z.]{0,6}$/.test(key) || key === 'USDE') return;
  const stock = stocks.get(key) ?? { ticker: key, name: NAMES[key] ?? '', tokens: [] };
  stock.name ||= tidy(name);
  stocks.set(key, stock);
  const same = value => (chain === '501' ? value : value.toLowerCase());
  if (!stock.tokens.some(token => token.chain === chain && same(token.address) === same(address))) stock.tokens.push({ chain, address, issuer, symbol });
}

// Robinhood: its asset registry. First, so its company names win.
const robinhood = await json('https://api.robinhood.com/rhj/assets');
for (const asset of robinhood.assets ?? []) {
  const deployment = asset.status === 'ASSET_STATUS_ACTIVE' && asset.deployments?.find(d => d.chainId === 4663);
  if (deployment) add(asset.tokenSymbol, '4663', deployment.contractAddress, 'Robinhood', asset.tokenSymbol, asset.tokenName);
}

// xStocks (Backed). Only Solana: its other deployments have no DEX liquidity to trade against.
for (let page = 0; page < 60; page++) {
  const data = await json(`https://api.xstocks.fi/api/v2/public/assets?page=${page}`);
  for (const asset of data.nodes) {
    const solana = asset.deployments.find(d => d.network === 'Solana');
    if (!solana || !asset.underlyingSymbol) continue;
    add(asset.underlyingSymbol, '501', solana.address, 'xStocks', asset.symbol, asset.name);
    const listed = stocks.get(asset.underlyingSymbol.toUpperCase());
    if (listed) listed.logo ??= asset.logo;
  }
  if (!data.page?.hasNextPage) break;
}

// Ondo: its published token list for Ethereum and BNB Chain.
const ondo = await json('https://raw.githubusercontent.com/ondoprotocol/ondo-global-markets-token-list/main/tokenlist.json');
for (const token of ondo.tokens) {
  if (token.symbol.endsWith('on') && [1, 56].includes(token.chainId)) add(token.symbol.slice(0, -2), String(token.chainId), token.address, 'Ondo', token.symbol, token.name);
}

// Binance's tokenized-stock list: its own bStocks, plus the Solana addresses of Ondo tokens, which Ondo's list omits.
const binance = (await json('https://www.binance.com/bapi/defi/v1/public/wallet-direct/buw/wallet/market/token/rwa/stock/detail/list/ai')).data;
for (const token of binance) {
  if (token.type === 3 && token.chainId === '56') add(token.ticker, '56', token.contractAddress, 'bStocks', token.symbol);
  if (token.type === 1 && token.chainId === 'CT_501') add(token.ticker, '501', token.contractAddress, 'Ondo', token.symbol);
}

// Coinbase: the contract links on base.org/stocks.
const base = await text('https://www.base.org/stocks');
const links = [...base.matchAll(/basescan\.org\/token\/(0x[0-9a-fA-F]{40})/g)];
for (const ticker of new Set([...base.matchAll(/tokenized-stocks\/prospectus\/([A-Z]+)c\.pdf/g)].map(m => m[1]))) {
  const at = base.indexOf(`prospectus/${ticker}c.pdf`);
  const near = [...links].sort((a, b) => Math.abs(a.index - at) - Math.abs(b.index - at))[0];
  if (near) add(ticker, '8453', near[1], 'Coinbase', `${ticker}c`);
}

// EQX: the Elysium contract table of its token registry.
const eqx = await text('https://docs.eqxlabs.io/developers/token-registry.md');
const table = eqx.split('## Elysium contracts')[1]?.split('\n## ')[0] ?? '';
for (const [, symbol, address] of table.matchAll(/\|\s*(EQ[A-Z]+)\s*\|[^|]*?(0x[0-9a-fA-F]{40})/g)) add(symbol.slice(2), '99901', address, 'EQX', symbol);

// Backpack Securities: the Solana mints of its own asset API. An entry named only by its symbol is skipped.
for (const asset of await json('https://api.backpack.exchange/api/v1/assets')) {
  const mint = asset.symbol.endsWith('.US') && asset.displayName !== asset.symbol && asset.tokens?.find(t => t.blockchain === 'Solana')?.contractAddress;
  if (mint) add(asset.symbol.slice(0, -3), '501', mint, 'Backpack', asset.symbol.slice(0, -3), asset.displayName);
}

// One answer holds at most 30 markets, so a full one is asked again in halves.
async function markets(network, addresses) {
  let pairs;
  for (let attempt = 1; !pairs; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 350));
    pairs = await json(`https://api.dexscreener.com/tokens/v1/${network}/${addresses.join(',')}`).catch(error => { if (attempt === 6) throw error; });
    if (!pairs) await new Promise(resolve => setTimeout(resolve, 15000));
  }
  if (pairs.length < 30 || addresses.length === 1) return pairs;
  const half = Math.ceil(addresses.length / 2);
  return [...pairs, ...await markets(network, addresses.slice(0, half)), ...await markets(network, addresses.slice(half))];
}

// Deepest market of every stock, from DexScreener in batches of 30.
const deepest = new Map();
for (const [chain, network] of Object.entries(DEXSCREENER)) {
  const entries = [...stocks.values()].flatMap(stock => stock.tokens.filter(t => t.chain === chain).map(t => [stock.ticker, t.address]));
  for (let i = 0; i < entries.length; i += 30) {
    const batch = entries.slice(i, i + 30);
    const pairs = await markets(network, batch.map(e => e[1]));
    for (const [ticker, address] of batch) {
      for (const pair of pairs) {
        if (pair.baseToken?.address?.toLowerCase() === address.toLowerCase()) deepest.set(ticker, Math.max(deepest.get(ticker) ?? 0, pair.liquidity?.usd ?? 0));
      }
    }
  }
  console.log('checked', network, entries.length);
}

// Funds are listed apart from companies. Ondo labels each asset; names cover the ones Ondo does not issue.
const ondoAssets = (await json('https://app.ondo.finance/api/v2/assets')).assets;
const kinds = new Map(ondoAssets.map(asset => [asset.ticker, asset.tags?.find(tag => tag.categorySlug === 'instrument-type')?.tagSlug]));
const FUND_NAME = /\b(ETF|ETN|ETP|Fund|iShares|SPDR|ProShares|Direxion|Vanguard|Invesco|VanEck|Global X|WisdomTree|KraneShares|Roundhill|Defiance|GraniteShares|YieldMax|T-?Rex|Leveraged|Daily|Bull|Bear|Index|Trust)\b/i;
const rawNames = new Map((robinhood.assets ?? []).map(asset => [asset.tokenSymbol, asset.tokenName]));
for (const stock of stocks.values()) {
  const kind = kinds.get(stock.ticker);
  const named = [rawNames.get(stock.ticker), stock.name, ondoAssets.find(asset => asset.ticker === stock.ticker)?.assetName].some(name => FUND_NAME.test(name ?? ''));
  if (named || (kind && kind !== 'stock')) stock.etf = true;
}

const list = [...stocks.values()]
  .filter(stock => (deepest.get(stock.ticker) ?? 0) >= MIN_LIQUIDITY)
  .sort((a, b) => deepest.get(b.ticker) - deepest.get(a.ticker))
  .map(stock => ({ ...stock, name: stock.name || stock.ticker }));
writeFileSync(new URL('../shared/stock-registry.json', import.meta.url), JSON.stringify(list, null, 1) + '\n');
const per = {};
for (const stock of list) for (const token of stock.tokens) per[token.chain] = (per[token.chain] ?? 0) + 1;
console.log(list.length, 'stocks;', per, 'of', stocks.size, 'issued');

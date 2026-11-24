// Wallet balances without OKX. Solana: full scan of both token programs over RPC. Ethereum: Blockscout token list.
// Other EVM chains (their explorers sit behind bot checks): native balance + balanceOf for tokens already known
// for this wallet (Mopao ledger, last good snapshot, payment stablecoins). Prices: DexScreener + native ticker.
import {EVM_CHAINS, SOLANA, addressKey} from '../shared/chains.mjs';
import {evm, sol, erc20Balance, erc20Meta, units} from './chain-reads.mjs';
import {nativeUsd, tokenPricesUsd} from './native-prices.mjs';
import {USD_STABLES} from './trade-ledger.mjs';

const TOKEN_PROGRAMS = ['TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA', 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb'];
const WSOL = 'So11111111111111111111111111111111111111112';
const NATIVE_SYMBOL = {'99901': 'HYPE'};

/** @returns {{assets: object[], complete: boolean}} complete=false when only known tokens could be checked. */
export async function fallbackAssets(chain, wallet, knownTokens = []) {
 const rows = chain === SOLANA ? await solanaRows(wallet) : await evmRows(chain, wallet, knownTokens);
 const tokens = rows.list.filter(r => !r.native).map(r => r.address);
 const [prices, native] = await Promise.all([tokenPricesUsd(chain, tokens).catch(() => new Map()), nativeUsd(chain).catch(() => null)]);
 const assets = rows.list.map(r => {
  const info = r.native ? null : prices.get(addressKey(chain, r.address));
  const price = r.native ? native : (USD_STABLES[chain] || []).includes(addressKey(chain, r.address)) ? info?.price ?? 1 : info?.price ?? null;
  return {address: r.native ? '' : r.address, chain, native: r.native, symbol: r.symbol || info?.symbol || 'Token', balance: r.balance, price,
   value: price === null ? null : price * Number(r.balance), risk: false, ...(info?.logo ? {logo: info.logo} : {})};
 });
 return {assets, complete: rows.complete};
}

async function solanaRows(wallet) {
 const [lamports, ...programs] = await Promise.all([
  sol('getBalance', [wallet, {commitment: 'confirmed'}]),
  ...TOKEN_PROGRAMS.map(programId => sol('getTokenAccountsByOwner', [wallet, {programId}, {encoding: 'jsonParsed', commitment: 'confirmed'}], true)),
 ]);
 const list = [], byMint = new Map();
 if (BigInt(lamports.value) > 0n) list.push({native: true, address: '', symbol: 'SOL', balance: units(lamports.value, 9)});
 for (const account of programs.flatMap(p => p.value || [])) {
  const info = account.account?.data?.parsed?.info, amount = info?.tokenAmount;
  if (!info || !amount || BigInt(amount.amount) === 0n) continue;
  const old = byMint.get(info.mint);
  byMint.set(info.mint, {raw: (old?.raw || 0n) + BigInt(amount.amount), decimals: amount.decimals});
 }
 for (const [mint, {raw, decimals}] of byMint) list.push({native: false, address: mint, symbol: mint === WSOL ? 'WSOL' : null, balance: units(raw, decimals)});
 return {list, complete: true};
}

async function evmRows(chain, wallet, knownTokens) {
 const list = [];
 const raw = BigInt(await evm(chain, 'eth_getBalance', [wallet, 'latest']));
 if (raw > 0n) list.push({native: true, address: '', symbol: NATIVE_SYMBOL[chain] || EVM_CHAINS[chain]?.native || 'ETH', balance: units(raw, 18)});
 if (chain === '1') {
  const found = await blockscoutTokens('https://eth.blockscout.com', wallet).catch(() => null);
  if (found) return {list: [...list, ...found], complete: true};
 }
 const candidates = [...new Set([...knownTokens, ...(USD_STABLES[chain] || []), ...(EVM_CHAINS[chain] ? [EVM_CHAINS[chain].wrapped] : [])].map(a => String(a).toLowerCase()).filter(a => /^0x[0-9a-f]{40}$/.test(a)))].slice(0, 80);
 const results = await Promise.allSettled(candidates.map(async token => {
  const balance = await erc20Balance(chain, token, wallet);
  if (balance === 0n) return null;
  const meta = await erc20Meta(chain, token);
  return {native: false, address: token, symbol: meta.symbol, balance: units(balance, meta.decimals)};
 }));
 for (const r of results) if (r.status === 'fulfilled' && r.value) list.push(r.value);
 return {list, complete: false};
}

async function blockscoutTokens(host, wallet) {
 const response = await fetch(`${host}/api/v2/addresses/${wallet}/token-balances`, {signal: AbortSignal.timeout(12000), headers: {accept: 'application/json'}});
 if (!response.ok) throw Error('Explorer unavailable');
 const rows = await response.json();
 if (!Array.isArray(rows)) throw Error('Unexpected explorer response');
 return rows.filter(r => r.token?.type === 'ERC-20' && BigInt(r.value || '0') > 0n && r.token.decimals != null)
  .map(r => ({native: false, address: r.token.address_hash.toLowerCase(), symbol: r.token.symbol, balance: units(r.value, Number(r.token.decimals))}));
}

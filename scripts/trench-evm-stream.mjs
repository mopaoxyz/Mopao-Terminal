// Real-time launches on EVM chains (Base, Ethereum, Robinhood, BSC) the way terminals do it:
//  - every token contract born in a block is found from its first mint (address-less Transfer-from-0 logs) and
//    every new DEX pool from PairCreated / PoolCreated / V4 Initialize (token without code one block earlier);
//  - the launchpad is identified from the launch transaction (known launchpad contracts, verified Sourcify contract
//    names, the token's metadata URI host, learned factory names), never from contracts that only touch the token
//    (Permit2, per-token curve contracts, ...);
//  - image/socials come from the token's own metadata (tokenURI() or the launch event), DexScreener as a fallback;
//  - trades: V2/V3/V4 swaps of tracked pools and bonding-curve buys/sells (Pons V2) -> MC, B/S counts, volume,
//    real bonding % from the curve reserves, graduation only from the launchpad's own migration event.
// Lists keep the last N tokens (not an age cutoff) and are persisted to .cache/evm-trenches.json, so a quiet chain
// still shows a full New / Graduating / Graduated column after a restart (like BasedBot).
// Polled per new block while someone views a Trenches list of that chain (stopped after 60s without viewers).
import {keccak256, toHex, decodeAbiParameters, encodeFunctionData, decodeFunctionResult} from 'viem';
import {readFileSync, writeFileSync, mkdirSync, renameSync} from 'node:fs';
import {join} from 'node:path';
import {EVM_CHAINS} from '../shared/chains.mjs';
import {nativeUsd, tokenPricesUsd} from './native-prices.mjs';
import {HolderBook} from './holder-stats.mjs';
import {fetchTokenMeta, imageUrl} from './token-metadata.mjs';
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef', APPROVAL = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925';
const EP06 = '0x5ff137d4b0fdcd49dca30c7cf57e578a026d2789', EP07 = '0x0000000071727de22e5e9d8baf0edac6f37da032';
const ENTRY_POINTS = new Set([EP06, EP07]);

const t = s => keccak256(toHex(s));
const T = {
 pairCreated: t('PairCreated(address,address,address,uint256)'), poolCreated: t('PoolCreated(address,address,uint24,int24,address)'),
 initialize: t('Initialize(bytes32,address,address,uint24,int24,address,uint160,int24)'),
 swapV4: t('Swap(bytes32,address,int128,int128,uint160,uint128,int24,uint24)'), swapV3: t('Swap(address,address,int256,int256,uint160,uint128,int24)'),
 swapV2: t('Swap(address,uint256,uint256,uint256,uint256,address)'), sync: t('Sync(uint112,uint112)'), initV3: t('Initialize(uint160,int24)'),
 // Pons V2 (PonsV2LaunchFactory + one curve contract per token; verified on Sourcify, decoded from live txs 2026-11-13).
 // Livo (github.com/LivoLaunchpad/livo-contracts): constant-product curve, graduates to Uniswap at the ETH threshold.
 livoLaunched: t('TokenLaunched(address,uint256,uint256)'), livoBuy: t('LivoTokenBuy(address,address,uint256,uint256,uint256)'),
 livoSell: t('LivoTokenSell(address,address,uint256,uint256,uint256)'), livoGraduated: t('TokenGraduated(address,uint256,uint256)'),
 ponsLaunched: t('TokenLaunched(address,address,address,address,uint256,uint256)'), ponsGraduated: t('PoolGraduated(address,uint256,uint256,uint256)'),
 curveBuy: t('CurveBuy(address,address,uint256,uint256,uint256,uint256)'), curveSell: t('CurveSell(address,address,uint256,uint256,uint256,uint256)'),
 // Flap Portal (BSC; verified Portal.sol behind a proxy): launches, curve trades, progress, migration to the DEX.
 flapCreated: t('TokenCreated(uint256,address,uint256,address,string,string,string)'), flapBought: t('TokenBought(uint256,address,address,uint256,uint256,uint256,uint256)'),
 flapSold: t('TokenSold(uint256,address,address,uint256,uint256,uint256,uint256)'), flapProgress: t('FlapTokenProgressChanged(address,uint256)'), flapDex: t('LaunchedToDEX(address,address,uint256,uint256)'),
 // Montra (montramarkets.xyz/docs/events): Graduated(bytes32 indexed poolId) from its hook when the price crosses the graduation line.
 montraGraduated: t('Graduated(bytes32)'),
 // Doppler Airlock: one Create per Doppler launch (Bankr, Long.xyz, Anoncoin, ...).
 dopplerCreate: t('Create(address,address,address,address)'),
};
const ZERO = '0x0000000000000000000000000000000000000000';
// Factories / PoolManagers per chain. Robinhood's RPC accepts address-less log filters, so it watches every emitter.
// block = typical block time (ms; re-measured at runtime), chunk = max block span of an address-filtered log query.
const CHAINS = {
 '8453': {rpc: 'https://base-rpc.publicnode.com', poolManager: '0x498581ff718922c3f8e6a244956af099b2652b2b', block: 2000, chunk: 5000,
  factories: {'0x498581ff718922c3f8e6a244956af099b2652b2b': 'Uniswap V4', '0x33128a8fc17869897dce68ed026d694621f6fdfd': 'Uniswap V3', '0x8909dc15e40173ff4699343b6eb8132c65e18ec6': 'Uniswap V2'},
  stables: ['0x833589fcd6edb6e08f4c7c32d4f71b54bda02913']},
 '1': {rpc: 'https://ethereum-rpc.publicnode.com', poolManager: '0x000000000004444c5dc75cb358380d2e3de08a90', block: 12000, chunk: 5000,
  factories: {'0x000000000004444c5dc75cb358380d2e3de08a90': 'Uniswap V4', '0x1f98431c8ad98523631ae4a59f267346ea31f984': 'Uniswap V3', '0x5c69bee701ef814a2b6a3edd4b1652cb9cc5aa6f': 'Uniswap V2'},
  stables: ['0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', '0xdac17f958d2ee523a2206206994597c13d831ec7']},
 // Robinhood Chain: ~0.1s blocks (measured 2026-11-13), address-less queries up to 30k blocks, address-filtered 100k.
 '4663': {rpc: null, poolManager: '0x8366a39cc670b4001a1121b8f6a443a643e40951', block: 105, chunk: 100000, factories: null, stables: ['0x5fc5360d0400a0fd4f2af552add042d716f1d168']},
 // Elysium (Kinetiq L2): ~0.42s blocks (measured 2026-11-25). Two free RPCs share the load (tested 2026-11-25): Kinetiq's own
 // is the only one taking address-less / >10-address log filters and historical eth_calls (100k blocks, max 10k logs, tight
 // rate limit) -> `openLogs`; publicnode takes up to 10 addresses over 50k blocks with no log cap and latest-state calls -> `rpc`;
 // drpc answers historical eth_calls (archive) and batches without a tight limit -> `archive`.
 // v4 PoolManagers: Uniswap's (Uniswap/contracts deployments/99901.md) plus the launchpads' own forks: eleos, Quoted
 // (betweenquotes.xyz bundle `poolManager`), Kleos V4 (thekleos.xyz bundle `v4.poolManager`) and Boxa (its pools' Swap emitter).
 '99901': {splitCreate: true, every: 1500, rpc: 'https://elysium-rpc.publicnode.com', openLogs: 'https://rpc.elysium.kinetiq.xyz', archive: 'https://elysium.drpc.org', poolManager: '0xe2e105d3f7209a9da11f83ccf3e7398a753823f1', poolManagers: ['0xe2e105d3f7209a9da11f83ccf3e7398a753823f1', '0x5c54a7293d96b11a29a0256ee8dfdbc3059637da', '0x5fb015a49f5b35073f9ce01c2adb287a75f89600', '0xb308b5df891c300a5f5a5b8fdbc30108ba842490', '0x06c63714fbf1f5753017123e2fcfdede4540b2c4'],
  block: 420, chunk: 50000, factories: null, stables: ['0xb47c4c8f73f009cc0c0d3f92b388d13e293f0b65']},
 '56': {rpc: 'https://bsc-rpc.publicnode.com', poolManager: '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df', block: 450, chunk: 5000,
  factories: {'0xca143ce32fe78f1f7019d7d551a6402fc5350c73': 'PancakeSwap V2', '0x0bfbcf9fa4f9c56b0f40a671ad40e0805a091865': 'PancakeSwap V3', '0x28e2ea090877bf75740558f6bfb36a5ffee9e9df': 'Uniswap V4'},
  stables: ['0x55d398326f99059ff775485246999027b3197955', '0x8ac76a51cc950d9822d68b83fe1ad97b32cd580d', '0x8d0d000ee44948fc98c9b98a4fa4921476f08b0d']},
};
// Launchpads whose graduation is a price line on their own launch pool (no curve, no migration): progress =
// ln(price / opening price) / ln(multiple). Montra: 16.8x the opening price (tick offset 28,200; montramarkets.xyz/docs/build).
const PRICE_LINE = {Montra: 16.8};
// A price-line pool is in Final Stretch once it has moved at all toward its line (BasedBot lists Montra pools from 1%).
const PRICE_LINE_STRETCH = 1;
// Chains whose launch pools are measured from price instead of the PoolManager's token balance. Elysium launchpads seed
// a single-sided position from the opening price to the top of the range (volta.family/docs) and some top it up later
// (eleos: 330M tokens in the pool at launch, 1B later), so the balance says nothing. For such a range the share of the
// inventory bought is exactly 1 - sqrt(open / price), counted from the Initialize price (dev buys included, like BasedBot,
// whose Elysium Migrated column lists eleos launches a minute old): >= 3% = Final Stretch, >= 15% = graduated, the same
// launch-pool bands as other chains. Launchpads with an official line (PRICE_LINE) use that instead.
const PRICE_PROGRESS = {'99901': true}, PRICE_STRETCH = 3, PRICE_DONE = 15;
// Graduation events by pool id, per chain: [emitter, topic].
const GRAD_EVENTS = {'99901': [['0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec', T.montraGraduated]]};
// Chains whose backfill also loads the most traded launches of the last hours (Elysium: ~1k launches a day, most never
// trade, so the newest 150 alone leave Graduating / Graduated nearly empty).
const ACTIVE_BACKFILL = {'99901': 150};
// Launch history read by the backfill, per chain (default BACKFILL_SPAN).
const LAUNCH_SPAN = {'99901': 4 * 86400000};
// Launchpads that run their own PoolManager: a v4 pool there names the token when nothing else did (Boxa launches go
// through an ERC-4337 EntryPoint, so the launch tx's `to` says nothing).
const MANAGER_NAMES = {'99901': {'0x5c54a7293d96b11a29a0256ee8dfdbc3059637da': 'eleos', '0xb308b5df891c300a5f5a5b8fdbc30108ba842490': 'Kleos V4', '0x06c63714fbf1f5753017123e2fcfdede4540b2c4': 'Boxa V4'}};
// Other wrapped-HYPE contracts launchpads pair with (the Kleos and Quoted WETH9 deploys, checked 2026-11-25: totalSupply ==
// HYPE held, deposit/withdraw): priced as the native coin.
const NATIVE_ALIASES = {'99901': ['0x0269031ace34a7821e9d9980d087c35ce7c19eef', '0x5ab377328592c03b5e7adb09254adb043f91fa11', '0x01f5d30d9a680b2f806949b3214e9fc5f29490da']};
const isNativeAlias = (chain, x) => Boolean(NATIVE_ALIASES[chain]?.includes(x));
/** Every v4 PoolManager of a chain (Elysium has several). */
const managersOf = chain => CHAINS[chain].poolManagers || (CHAINS[chain].poolManager ? [CHAINS[chain].poolManager] : []);
/** PoolManagers of these v4 pools (launchpads such as ElysPump / Kleos run their own v4 fork), plus the chain's own. */
const managersFor = (chain, list) => [...new Set([...managersOf(chain), ...list.map(p => p?.manager).filter(Boolean)])];
// Launchpad contracts identified from launch transactions (Sourcify names / proxy implementations / metadata host).
const LAUNCHPADS = {
 // Flap (docs.flap.sh deployed addresses): bonding-curve Portal, VaultPortal (tax token + vault), Pool Launch Portal (BSC,
 // straight into a DEX pool). Toshi Mart (Base) runs Flap's Portal v4. Printr uses one address on every chain.
 '56': {'0x78eae9537c0ef90dfe9b7ae964682fe8138afe31': 'Genius.fun', '0x15cfd2dc8278fb87a1783ef42111618e20874365': 'Gang', '0x1b8f3f69dfa0a7f63d308c7eb0fd38d8b099966e': 'Gang', '0x9dd16b73f624bdd8a210cbb2602fdf70f1b450b8': 'Gang', '0x29cad997f3cf1aa9ca51e12be29c09e3e00f119a': 'O1 Launchpad', '0x993ffbbcc174763fc1b1041d3ae73d71a1632acc': 'O1 Launchpad', '0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0': 'Flap', '0x90497450f2a706f1951b5bdda52b4e5d16f34c06': 'Flap', '0x000042108465206185a077edc3f3fd2b49060000': 'Flap', '0xb77726291b125515d0a7affeea2b04f2ff243172': 'Printr'},
 // Flaunch (@flaunch/sdk address constants for Base: position managers = v4 hooks, Flaunch NFT, zaps); Ape Store (Bitquery docs).
 // Base's native B20 token factory (system address): anyone mints B20 tokens through it, so it only says "B20";
 // o1's own data relabels the B20 launches o1 made (trenches-server identity fill).
 '8453': {'0xb20f000000000000000000000000000000000000': 'B20', '0x39d104b3258b6a18c5d5d967cda182ded20bef7f': 'Notus', '0x23231924281b34bb28f10d854db8d2dcbd7f78c5': 'Notus', '0x51bba15255406cfe7099a42183302640ba7dafdc': 'Flaunch', '0xf785bb58059fab6fb19bdda2cb9078d9e546efdc': 'Flaunch', '0x23321f11a6d44fd1ab790044fdfde5758c902fdc': 'Flaunch', '0x588c683ecc450f8b2aadb13d7f63792b840425dc': 'Flaunch', '0x8dc3b85e1dc1c846ebf3971179a751896842e5dc': 'Flaunch', '0x6ea0edee449a287504990df8d87951b9436825dc': 'Flaunch', '0xcc7a4a00072ccbeeebd999edc812c0ce498fb63b': 'Flaunch', '0xb4512bf57d50fbcb64a3adf8b17a79b2a204c18c': 'Flaunch', '0x516af52d0c629b5e378da4dc64ecb0744ce10109': 'Flaunch', '0x475a09618bfd00fa4cb03b8504e95b62075e6f7d': 'Flaunch', '0xc5b2e8f197407263f4b62a35c71bfc394ecf95d5': 'Flaunch', '0x299c7e6992a4630d77a8cbd60aa78e17189e53f7': 'Flaunch', '0x39112541720078c70164ea4deb61f0a4811910f9': 'Flaunch', '0xf787d757674b21efd713fb636b16ed994bfa82a8': 'Flaunch', '0xdf22fe67b69916aeff4846ecb45db0b9016092f6': 'Flaunch', '0xe753a351fb498051a09dc130fcc29aebc76525dc': 'Flaunch', '0xcc6c194fd1d2fbe5fcf2f228dfdf3892bfc76c9c': 'Flaunch', '0x4dc442403e8c758425b93c59dc737da522f32640': 'Flaunch', '0xd7e0c1d2b2a588cec3b2bdc9428ffe59b739749b': 'Flaunch', '0x68d967d25806fef4aa134db031cdcc55d3e20f92': 'Flaunch', '0xfa9e8528ee95eb109bffd1a2d59cb95b300a672a': 'Flaunch', '0x0bf8edd756ff6caf3f583d67a9fd8b237e40f58a': 'Ape Store',
  // BondKit (b3.fun, docs.b3.fun/bondkit/networks): curve then Uniswap v4 migration.
  '0x5d641bbb206d4b5585eccd919f36270200a9a2ad': 'BondKit', '0xb36f4a2fb18b745ef8ed31452781a463d2b3f0cc': 'BondKit',
  '0x29cad997f3cf1aa9ca51e12be29c09e3e00f119a': 'O1 Launchpad', '0x53c59d8d335681d58f564cf62073fa3c57cf81ee': 'O1 Launchpad', '0x9c7155d7216454d9d894f792c8b5c564f2c66acc': 'O1 Launchpad', '0x0000bc1c4fd15dd79029af8f5d77d68ae4490000': 'Flap', '0x00003877386745d059d92fa39159595bdabf0000': 'Flap', '0x1ea172fb88c24dfc21ff6fa38762511c123ba948': 'Toshi Mart', '0xb77726291b125515d0a7affeea2b04f2ff243172': 'Printr'},
 '1': {'0x75d9ef48e30bcb0b658c1d387233fb52ebf9a4fe': 'Stroid', '0x0d62529346ac2c61f5c0582210d01214687bc0cc': 'Stroid', '0xb77726291b125515d0a7affeea2b04f2ff243172': 'Printr',
  // Sender (sender.family): factory + LaunchGuardHook; Programmable: launch hook (programmable.market API hookAddress).
  '0x90c7fa39a0121a50be9086d46dac36b7323b6cb8': 'Sender', '0xa6cc4ffa9ebaefd8ab7d3d018b0ae31ec5b760cc': 'Sender',
  '0x32d254aa08c053bd2fd14be4c6448e6a5f56e0cc': 'Programmable',
  // Livo: launchpad, factories, graduators, hook.
  '0xaa74aa89590e3b50be178ea970e490c173b61110': 'Livo', '0x78af7e41ab894fc2acd1b1c918e3cc6d710054b9': 'Livo', '0x9a996216c0cd3b1cdedc4d2a38e0ca94ebec3565': 'Livo',
  '0x042ed119f78b734407c6368a01d799c503df2e63': 'Livo', '0x1bb406cd19175fd707bae63aa1410f7621fac71d': 'Livo', '0x10392843021a1af0abe3b1a21f14673dc05340cc': 'Livo'},
 // o1 Launchpad (github.com/o1exchange/o1-launch-contracts): no curve, the token opens straight in a Uniswap v4 pool
 // behind TaxLaunchHook. Factory + hook per chain from its README.
 '4663': {
  '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e': 'Pons V2', // PonsV2LaunchFactory (TokenLaunched / PoolGraduated)
  '0xe33e9e479df8802cb0866d5d05258bec4cf62948': 'Pons V2', // PonsV2LaunchAndBuy
  '0x1eef016f22a943abc7dd11422edee9d235942104': 'Long.xyz', // proxy -> LongLaunchFactory (Doppler)
  '0x6fda94aceedc5a97171469a8873d00fb9983bb8c': 'Lunch', // proxy -> LunchV4PairLauncher (lunch.social)
  '0xd7e538e98a208fd19e46bc549ff4710c33664e18': 'fobo.fun', // FoboFactory
  '0xbd07ff9b0dd6f8b4026d2024dec126223fb99cad': 'Clank.trade', // ClankLaunchFactory
  '0x6666666666667849c56f2850848ce1c4da65c68b': 'Bankr', // ERC-4337 paymaster of Bankr launches (Doppler)
  '0x0ced7fc9420ec44fe23b3197e201da5c5db86728': 'Booming', // Booming (Sourcify)
  // From Mobula's Robinhood launchpad almanac (docs.mobula.io/almanac/robinhood-launchpads, read 2026-11-13).
  '0x22e99278308b393ea1260859b181ad7e78f5eeed': 'Long.xyz',
  '0xa5aab3f0c6eeadf30ef1d3eb997108e976351feb': 'Pons', '0x0c37a24f5d23a486fa692d1500881d698b1f77a4': 'Pons',
  '0xd9ec2db5f3d1b236843925949fe5bd8a3836fccb': 'Noxa.Fun',
  '0x6e4910ea5a04376032f6564da9a9e4e88b7a87c1': 'Ape.store',
  '0x1bed2687321074a198302c004036b51923812b18': 'Bottom.fun', '0xd23c94bd8cbeb48c169c020e16a844aeab2368cc': 'Bottom.fun',
  '0xc70e510e14710ea535cab7b2414860af63feab79': 'Bow.fun',
  '0x80b42aed46d73f47119dc444bea28a9e68f32bf4': 'DYOR.fun',
  '0x5fcc1df0dc020cf454e742e9a8ae2554c37a452c': 'Hood.fun', '0xc6a2941b962fb667786d7f4b97f7f965d6f0a4f8': 'Hood.fun',
  '0x16cf6788b762ee8969744586ed16fc5705140dd7': 'Klik', '0x745d717620052a97a22deee2e5eba59583f3e0cc': 'Klik',
  // Pools.trade (Uniswap Labs' launchpad: Liquidity Launcher, UERC20 token factory, Instant / Crowd strategies;
  // addresses from Bitquery's Pools.trade API page and Mobula's almanac).
  '0x0000ffffbe8efe702c8703ae3477ff5de3d319c0': 'Pools.trade', '0x000000e200088d55c39a11f609e5f667729ad49b': 'Pools.trade',
  '0x23f8209572b4a1c2ad88a42749e830791fb027f1': 'Pools.trade', '0xad44d55e7f8337c3ce113fbb591486e85be104b2': 'Pools.trade', '0x05d552391067389ee44fec3924157ed33f976000': 'Pools.trade',
  '0x60d73b21cdf2ea846ab3d58699bbbb8f29d72491': 'Pools.trade', '0x000000001f26a0044baa66024e7b6599c61963f8': 'Pools.trade',
  '0xb77726291b125515d0a7affeea2b04f2ff243172': 'Printr',
  '0x29cad997f3cf1aa9ca51e12be29c09e3e00f119a': 'O1 Launchpad', '0xe05521566199a3ba8d8721c0e44e96018eb1eacc': 'O1 Launchpad', // o1 factory + TaxLaunchHook
  '0xfd550c5dc070ea575a06a40f2e18304d85211663': 'Livo', '0x7843203be233b3be7e5017a68a64fdbf32b45ffe': 'Livo', '0xb637800dcd5c83913d828e961dbb964a9896f19d': 'Livo', '0x3828e402d901603efcbd71f03eba406b71f5e307': 'Livo', '0x071221210c33962eed92081e93e73e9a06149e92': 'Livo', '0xdb1902bc975992828616b0224d9c5ff907e9c0cc': 'Livo',
  '0x26605f322f7ff986f381bb9a6e3f5dab0beaeb09': 'Flap', '0xe9f7ab7de8fb8756acbb6a1cd13316a43308197b': 'Flap', // Flap Portal + VaultPortal
  '0xa3a71925be892c609ac4be4efe918dc9c35fc5e8': 'RealFun',
  '0xd861cb5dc71a0171e8f0f6586cadb069f3a35e4d': 'RobinFun',
 },
 // Elysium. From each launchpad's own docs (read 2026-11-25): ascendlaunch.gitbook.io/docs/developers/mainnet-contracts,
 // montramarkets.xyz/docs/contracts (registry), volta.family/docs#contracts, evermor.trade/docs#contracts; eleos from
 // docs.bitquery.io/docs/blockchain/elysium/elysium-launchpads-api. All matched to launch txs on chain (v4 Initialize hook + tx.to).
 // ElysPump and Kleos V4 run their own v4 PoolManager forks (DexScreener dexId elyspump / kleos v4 on their pools).
 // Names follow OKX memepump's protocol names so cards from both sources merge.
 '99901': {
  '0x38d3ef3a06d18fa3286fb5deafe611be725fcd15': 'Montra', '0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec': 'Montra', '0xf1e2fa75422f889e565f3142bdbf60b28dce2aa7': 'Montra',
  '0x9c73d179b2911e89a4edc47cfd78765990bc6761': 'eleos', '0x8680965555dcea2a4c0ed3a29e59a8aa424e6acc': 'eleos',
  '0xe0def4221b9840a610d4e7d55812a79a6431a8ec': 'Ascend', '0x63f6a8a8d0257c0363251a50cde8a8b1046e4d19': 'Ascend', '0xcde2fffa95c9543dec0dceddfe8d1182ecee438f': 'Ascend',
  '0x3ab88ddc3cf2a012af88b60828edb4553697e5dc': 'Volta', '0x821e3839923add0100b6f92d217dfcfa9eb272aa': 'Volta', '0x38d47e39beddde96e7db725569d9c5395bd279a0': 'Volta',
  '0x1b8748756b2f4f56dcadcd5366e90b8c59b4609e': 'Evermor', '0xc5a2ad712ebbca9f416bd9091731a7578c2a68cc': 'Evermor', '0x530b6e7600d24ebe984420d6359d8cf53b29e20d': 'Evermor',
  // Quoted (betweenquotes.xyz bundle: factory, hook, lister). ElysPump: hook on Quoted's PoolManager (DexScreener dexId elyspump) + its pair contract.
  '0xf13095464e2cec6074c4c405422188f177deed9d': 'Quoted', '0x92cc902b9ab7cc936ea30ea80d31f43994f4a0cc': 'Quoted', '0x9dd317f12f4ccd11a1643d794b15ed9fd97435b7': 'Quoted',
  '0xe11cafa5901b0aab51eb78251488400f9e4320cc': 'ElysPump', '0x367f85886af509e364c8190862bc714555fefc3e': 'ElysPump',
  // Kleos (thekleos.xyz bundle): V4 launchers / hooks / routers on its own PoolManager; v5 + v5Older on Uniswap's; legacy curve launchpads.
  '0x893217cbf5c054fd6ee56893b313a4b98c4403e4': 'Kleos V4', '0x3ad2ea50c1bffbde6fa47e219d2e1e838b22cb77': 'Kleos V4', '0x0c835e6a51717a514144d95c7f0a1c640179e0cc': 'Kleos V4',
  '0x772accb053609d361593345e361d2a6854ede8cc': 'Kleos V4', '0xba0b2699a9d21a2a138c494db82dfd2ffce3344c': 'Kleos V4', '0x819741d02bafa76f0eedf9ee8edab2a3eccd37de': 'Kleos V4',
  '0xc740d88a2ddc206e709f4218f07c8760fa026696': 'Kleos', '0x1c24b6d08220c9584df1e3d8a15ad7b0d9bc2e6a': 'Kleos', '0x15c7ee481ce8c57461bc8620adc5fb784374c240': 'Kleos',
  '0x0fa71294c909b11a0b805df4763ba576c69c2acc': 'Kleos', '0x1fe9c91651d42a74048dcfcfa63175f8a12eeacc': 'Kleos', '0xb59edafa76b9bc25e48f7afee64c87b449c89214': 'Kleos',
  '0x5dce834e8b2b3d989569f643c737d0196f273f03': 'Kleos', '0x0a5a6f444f70d708d041ca61ffee8fd845ccb56b': 'Kleos', '0x477ffee27461dbba611b79c0f3f16b65a7071d3e': 'Kleos',
  '0x2da68edff4588a77b55a829689c382f2acb39502': 'Kleos', '0xb15d5a0159fc11bf1a1f9e383b0de76440ec6fc3': 'Kleos', '0x6e3afddc49f5d43858a1fdd48184426ded11029b': 'Kleos', '0x7700cb672bbd853cf57e82ea14c3ebbaac3ec470': 'Kleos',
  // Elysium Machines (elysiummachines.xyz bundle: hook, router, locker); full.fun (full.fun bundle `elysiumMainnet.address`).
  '0x6fe870c2baae410d8204a3a1b2093f615b6fa8c0': 'Elysium Machines', '0xb08fc83f1f00d57d3bd7f2c23cc5acf2f61d51eb': 'Elysium Machines', '0x262e039b5336284b0b1b65b360c92804429f9fd6': 'Elysium Machines',
  '0xb2d4ff80da351e750b0e05b46849d407e186839f': 'full.fun',
 },
};
// Contracts that touch every token (approvals, routers, account abstraction): never a launchpad.
const INFRA = new Set(['0x4e3468951d49f2eea976ed0d6e75ffcb44a9a544', '0x5f9eb5f6726fe88d5e39867967f5b833d2fa3215', ZERO, '0x000000000022d473030f116ddee9f6b43ac78ba3', EP06, EP07, '0x58daec3116aae6d93017baaea7749052e8a04fa7', '0x6d0009504d129cf5002dba61d9ae8575aa79314c',
 '0xeb7c034704ef8dcd2d32324c1545f62fb4ad0862', ...Object.values(CHAINS).flatMap(c => c.poolManagers || [c.poolManager]), ...Object.values(EVM_CHAINS).map(c => c.wrapped)]);
// Pons V2 curve factories; Genius.fun (BSC) runs the same contracts (getLaunchedToken / phantomQuote / TokenLaunched / PoolGraduated).
const PONS = {'4663': {factory: '0x7ed598bcef8bd9edd8c97a195c6d13f40801ec7e', name: 'Pons V2'}, '56': {factory: '0x78eae9537c0ef90dfe9b7ae964682fe8138afe31', name: 'Genius.fun'}};
// LivoLaunchpad per chain (deployments.<chain>.mainnet.md in the Livo repo).
const LIVO = {'1': '0xaa74aa89590e3b50be178ea970e490c173b61110', '4663': '0xfd550c5dc070ea575a06a40f2e18304d85211663'};
const LIVO_THRESHOLD = 8.5e18; // ETH collected at graduation (Livo docs); TokenLaunched carries the exact value when seen
// Flap Portal per chain (Base portal found through a Base Flap token's curve pair: portal() on its beacon proxy).
// Bonding-curve Portal per chain, from docs.flap.sh "Deployed Contract Addresses" (read 2026-11-13).
const FLAP = {'56': '0xe2ce6ab80874fa9fa2aae65d277dd6b8e65c9de0', '8453': '0x0000bc1c4fd15dd79029af8f5d77d68ae4490000', '4663': '0x26605f322f7ff986f381bb9a6e3f5dab0beaeb09'};
const AIRLOCK = {'4663': '0xeb7c034704ef8dcd2d32324c1545f62fb4ad0862'};
// Launchpads that launch straight into a DEX pool: they never 'graduate' and are not in Graduating.
const DIRECT = /^(Montra|eleos|Ascend|Volta|Evermor|Quoted|Kleos|Kleos V4|Boxa V4|Elysium Machines|Sender|Programmable|Stockereum|EtherStreet|Qubits|BaseStonk|O1 Launchpad|o1.exchange|O1 Stocks|Clanker|Zora|Bankr|Doppler|Flaunch|Long\.xyz|Lunch|Anoncoin|fobo\.fun|Pangea|Atomic Green|Noxa\.Fun|Klik|Pools\.trade|RealFun|Booming|Stroid)$/;
// Metadata hosts -> launchpad.
const URI_BRANDS = [[/montra/i, 'Montra'], [/eleos/i, 'eleos'], [/ascend/i, 'Ascend'], [/elyspump/i, 'ElysPump'], [/kleos/i, 'Kleos'], [/boxa/i, 'Boxa'], [/volta/i, 'Volta'], [/evermor/i, 'Evermor'], [/quoted/i, 'Quoted'], [/openlaunch/i, 'OpenLaunch'], [/basestonk/i, 'BaseStonk'], [/anoncoin/i, 'Anoncoin'], [/lunch\.social/i, 'Lunch'], [/fobo\.fun/i, 'fobo.fun'], [/long\.xyz|uxento/i, 'Long.xyz'], [/bankr/i, 'Bankr'], [/pons\./i, 'Pons'],
 [/noxa/i, 'Noxa.Fun'], [/full\.fun/i, 'full.fun'], [/frontier/i, 'Frontier'], [/torch/i, 'Torch'], [/pangea/i, 'Pangea'], [/pools\.trade/i, 'Pools.trade'], [/zora/i, 'Zora'],
 [/clanker/i, 'Clanker'], [/virtuals/i, 'Virtuals'], [/flaunch/i, 'Flaunch'], [/flap\.sh/i, 'Flap'], [/programmable/i, 'Programmable'], [/strategy/i, 'Strategy']];

// Address-array log filters: publicnode (BSC, Base, Ethereum) accepts at most 10 addresses per eth_getLogs (more = the whole poll
// failed every tick and the BSC stream stood still). Larger lists are split and read in parallel.
const MAX_LOG_ADDRESSES = {'56': 10, '8453': 10, '1': 10}; // publicnode limit (Robinhood's own RPC has none)
/** Last poll failure per chain (a stuck stream shows up here instead of silently freezing the cards). */
export const pollErrors = {};
async function logsFor(chain, filter) {
 const list = Array.isArray(filter.address) ? filter.address : null, max = MAX_LOG_ADDRESSES[chain];
 if (!list || !max || list.length <= max) return call(chain, 'eth_getLogs', [filter]);
 const parts = [];
 for (let i = 0; i < list.length; i += max) parts.push(call(chain, 'eth_getLogs', [{...filter, address: list.slice(i, i + max)}]));
 return (await Promise.all(parts)).flat();
}
const rpcUrl = chain => process.env[`${EVM_CHAINS[chain].key.toUpperCase()}_LOGS_RPC`] || CHAINS[chain].rpc || EVM_CHAINS[chain].rpc(process.env);
// Like BasedBot, a chain's columns hold two days: launches of the last 48h stay tracked (curve / launch-pool progress,
// graduations) and the lists grow as new ones arrive instead of emptying when a chain is quiet.
const KEEP_NEW = 150, KEEP_LIST = 100, KEEP_TRACKED = 600, IDLE_STOP = 60000, BACKFILL_SPAN = 48 * 3600000, GRADUATED_SPAN = 5 * 86400000; // Graduated shows tokens up to 5 days old
const live = Object.fromEntries(Object.keys(CHAINS).map(c => [c, new Map()]));
const pools = Object.fromEntries(Object.keys(CHAINS).map(c => [c, new Map()])); // pool address or v4 id -> pool
const curves = Object.fromEntries(Object.keys(CHAINS).map(c => [c, new Map()])); // curve contract -> item
const pending = Object.fromEntries(Object.keys(CHAINS).map(c => [c, new Set()]));
let onChange = () => {};
export const setEvmListener = fn => { onChange = chain => { evmChanged(chain); fn(chain); }; };
const created = t => Number(t.createdTimestamp) || 0;
export const evmItems = chain => [...(live[chain]?.values() || [])].filter(t => t.symbol).sort((a, b) => created(b) - created(a)).slice(0, KEEP_NEW);
export const evmStreamChains = Object.keys(CHAINS);

const sleep = ms => new Promise(r => setTimeout(r, ms));
// Free RPCs throttle bursts (Robinhood answers "Rate Limit Hit, limit will reset in 60 seconds" to ~50 parallel
// calls): at most a few requests in flight per endpoint, rate-limit answers are retried after a pause.
const lanes = new Map();
const laneSize = url => /robinhood/.test(url) ? 4 : 8;
async function inLane(url, fn) {
 const lane = lanes.get(url) || lanes.set(url, {active: 0, queue: []}).get(url);
 if (lane.active >= laneSize(url)) await new Promise(r => lane.queue.push(r));
 lane.active++;
 try { return await fn(); } finally { lane.active--; lane.queue.shift()?.(); }
}
async function rpc(url, method, params, retries = 5) {
 for (let i = 0; ; i++) {
  const body = await inLane(url, async () => {
   const r = await fetch(url, {method: 'POST', signal: AbortSignal.timeout(12000), headers: {'content-type': 'application/json'}, body: JSON.stringify({jsonrpc: '2.0', id: 1, method, params})});
   return r.json().catch(() => ({error: {code: r.status, message: 'HTTP ' + r.status}}));
  });
  const limited = body.error && (body.error.code === 429 || /rate limit|too many/i.test(body.error.message || ''));
  if (limited && i < retries) { await sleep(1500 * 2 ** i); continue; }
  if (body.error) throw Error(body.error.message || 'rpc error ' + body.error.code);
  return body.result;
 }
}
/** JSON-RPC batch (one HTTP request): results in input order, null for failed entries. */
async function rpcBatch(url, calls) {
 if (!calls.length) return [];
 const body = await inLane(url, async () => (await fetch(url, {method: 'POST', signal: AbortSignal.timeout(15000), headers: {'content-type': 'application/json'},
  body: JSON.stringify(calls.map(([method, params], id) => ({jsonrpc: '2.0', id, method, params})))})).json());
 if (!Array.isArray(body)) throw Error('batch refused');
 const byId = new Map(body.map(x => [x.id, x.error ? null : x.result]));
 return calls.map((_, i) => byId.get(i) ?? null);
}
// Multicall3 (same address on every chain used here): many eth_calls in one request.
const MULTICALL = '0xca11bde05977b3631167028862be2a173976ca11';
const AGG3 = [{name: 'aggregate3', type: 'function', stateMutability: 'payable', inputs: [{name: 'calls', type: 'tuple[]', components: [{name: 'target', type: 'address'}, {name: 'allowFailure', type: 'bool'}, {name: 'callData', type: 'bytes'}]}],
 outputs: [{name: 'returnData', type: 'tuple[]', components: [{name: 'success', type: 'bool'}, {name: 'returnData', type: 'bytes'}]}]}];
async function multiRead(chain, calls) {
 const out = [];
 for (let i = 0; i < calls.length; i += 150) {
  const part = calls.slice(i, i + 150);
  const data = encodeFunctionData({abi: AGG3, functionName: 'aggregate3', args: [part.map(([target, callData]) => ({target, allowFailure: true, callData}))]});
  const hex = await call(chain, 'eth_call', [{to: MULTICALL, data}, 'latest']);
  out.push(...decodeFunctionResult({abi: AGG3, functionName: 'aggregate3', data: hex}).map(r => r.success ? r.returnData : '0x'));
 }
 return out;
}
/** Log filters without an address or with more than 10 go to the chain's `openLogs` endpoint when it has one (Elysium). */
const urlFor = (chain, filter) => (CHAINS[chain].openLogs && (!filter?.address || (Array.isArray(filter.address) && filter.address.length > 10)) && CHAINS[chain].openLogs) || rpcUrl(chain);
/** Historical eth_calls (a block number, not 'latest') need an archive node: `openLogs` too. */
const call = (chain, method, params) => rpc(method === 'eth_getLogs' ? urlFor(chain, params[0])
 : method === 'eth_call' && params[1] && params[1] !== 'latest' && (CHAINS[chain].archive || CHAINS[chain].openLogs) || rpcUrl(chain), method, params);
const word = (hex, i) => '0x' + hex.slice(2 + i * 64, 2 + (i + 1) * 64);
const addressAt = topic => ('0x' + topic.slice(26)).toLowerCase();
const num = hex => Number(BigInt(hex));
async function erc20(chain, token, selector) { return call(chain, 'eth_call', [{to: token, data: selector}, 'latest']); }
function text(hex) {
 const raw = String(hex || '').replace(/^0x/, '');
 if (raw.length < 64) return '';
 if (raw.length === 64) return Buffer.from(raw, 'hex').toString('utf8').replace(/\0+$/g, '').trim();
 const n = Number(BigInt('0x' + raw.slice(64, 128)));
 return n > 0 && n < 2000 ? Buffer.from(raw.slice(128, 128 + n * 2), 'hex').toString('utf8').trim() : '';
}

// ---- Block time (ms) per chain, measured: block numbers -> timestamps for launch ages ----------------------
const blockMs = Object.fromEntries(Object.entries(CHAINS).map(([c, v]) => [c, v.block]));
const measured = {};
async function measureBlockTime(chain) {
 if (measured[chain] && Date.now() - measured[chain] < 600000) return;
 measured[chain] = Date.now();
 try {
  const head = await call(chain, 'eth_getBlockByNumber', ['latest', false]), n = num(head.number), back = Math.min(n - 1, Math.round(3600000 / blockMs[chain]));
  const old = await call(chain, 'eth_getBlockByNumber', ['0x' + (n - back).toString(16), false]);
  const ms = (num(head.timestamp) - num(old.timestamp)) * 1000 / back;
  if (ms > 10 && ms < 60000) blockMs[chain] = ms;
 } catch { measured[chain] = 0; }
}
const timeOf = (chain, block, head, headTime) => String(Math.min(Date.now(), Math.round(headTime - Math.max(0, head - block) * blockMs[chain])));

const state = {}, demand = {};
const nativePrice = {};
for (const chain of Object.keys(CHAINS)) {
 const refresh = () => nativeUsd(chain).then(p => { nativePrice[chain] = p; }).catch(() => {});
 refresh(); setInterval(refresh, 30000).unref?.();
}
/** Called on every Trenches request for an EVM chain. */
export function touchEvmStream(chain) {
 if (!CHAINS[chain]) return;
 demand[chain] = Date.now();
 measureBlockTime(chain);
 touchMintScan(chain);
 backfillOnce(chain);
 if (state[chain]) return;
 const s = state[chain] = {next: null, busy: false};
 const timer = setInterval(async () => {
  if (Date.now() - demand[chain] > IDLE_STOP) { clearInterval(timer); delete state[chain]; return; }
  if (s.busy || Date.now() < (s.coolUntil || 0)) return;
  s.busy = true;
  try {
   const latest = await call(chain, 'eth_getBlockByNumber', ['latest', false]), head = num(latest.number), headTime = num(latest.timestamp) * 1000;
   const from = s.next ?? head - Math.min(chain === '4663' ? 1500 : 100, Math.round(180000 / blockMs[chain])); // backfill ~3 min
   if (from > head) return;
   const to = Math.min(head, from + (chain === '4663' ? 2000 : 200)), range = {fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16)};
   const c = CHAINS[chain], tracked = [...pools[chain].values()];
   // splitCreate (Elysium): v4 launches are read by PoolManager address from the endpoint without a request limit, so a limit on
   // the one endpoint that answers address-less filters can never stall new tokens. The rare v2/v3 pools come from that
   // endpoint without waiting or blocking the tick.
   const queries = [c.splitCreate
    ? Promise.all([logsFor(chain, {...range, address: c.poolManagers, topics: [T.initialize]}), rpc(c.openLogs, 'eth_getLogs', [{...range, topics: [[T.pairCreated, T.poolCreated]]}], 0).catch(() => [])]).then(parts => parts.flat())
    : logsFor(chain, {...range, ...(c.factories ? {address: Object.keys(c.factories)} : {}), topics: [[T.pairCreated, T.poolCreated, T.initialize]]})];
   const v4Pools = tracked.filter(p => p.kind === 'v4'), v4 = v4Pools.map(p => p.id), v23 = tracked.filter(p => p.kind === 'v2' || p.kind === 'v3').map(p => p.id);
   if (v4.length) queries.push(call(chain, 'eth_getLogs', [{...range, address: managersFor(chain, v4Pools), topics: [T.swapV4, v4]}]));
   if (v23.length) queries.push(logsFor(chain, {...range, address: v23, topics: [[T.swapV3, T.swapV2, T.sync, T.initV3]]}));
   const curveAddrs = [...curves[chain].keys()];
   if (curveAddrs.length) queries.push(logsFor(chain, {...range, address: curveAddrs, topics: [[T.curveBuy, T.curveSell]]}));
   if (FLAP[chain]) queries.push(call(chain, 'eth_getLogs', [{...range, address: FLAP[chain], topics: [[T.flapBought, T.flapSold, T.flapProgress, T.flapDex]]}]).then(logs => logs.map(l => ({...l, flap: true}))));
   if (LIVO[chain]) queries.push(logsFor(chain, {...range, address: LIVO[chain], topics: [[T.livoLaunched, T.livoBuy, T.livoSell, T.livoGraduated]]}).then(logs => logs.map(l => ({...l, livo: true}))));
   for (const [address, topic] of GRAD_EVENTS[chain] || []) queries.push(call(chain, 'eth_getLogs', [{...range, address, topics: [topic]}]).then(logs => logs.map(l => ({...l, poolGrad: true}))));
   if (PONS[chain]) queries.push(call(chain, 'eth_getLogs', [{...range, address: PONS[chain].factory, topics: [[T.ponsLaunched, T.ponsGraduated]]}]).then(logs => logs.map(l => ({...l, pons: true}))));
   // Token transfers of tracked launches -> holders, top 10, dev, snipers, bundlers.
   // BSC: transfers of the 60 newest launches only (10 addresses per read there; older cards use evm-holders.mjs).
   const tokens = [...live[chain].values()].filter(i => i.book).sort((a, b) => created(b) - created(a)).slice(0, MAX_LOG_ADDRESSES[chain] ? 60 : Infinity).map(i => i.tokenAddress);
   if (tokens.length) queries.push(logsFor(chain, {...range, address: tokens, topics: [TRANSFER]}).then(logs => logs.map(l => ({...l, transfer: true})), error => { if (!c.splitCreate) throw error; return []; }));
   const [createdLogs, ...activity] = await Promise.all(queries);
   await Promise.all(createdLogs.map(log => onCreate(chain, log, head, headTime).catch(() => {})));
   for (const log of activity.flat().sort((a, b) => num(a.blockNumber) - num(b.blockNumber) || num(a.logIndex) - num(b.logIndex))) { try { onActivity(chain, log, head, headTime); } catch { /* skip */ } }
   s.next = to + 1;
  } catch (e) {
   const msg = String(e?.message || e);
   // Rate limited: skip the next ~5s of ticks instead of retrying at full speed.
   if (/too many|rate limit|429/i.test(msg)) s.coolUntil = Date.now() + 5000;
   if (!/beyond current head/.test(msg)) pollErrors[chain] = {at: Date.now(), message: msg.slice(0, 160)};
  } finally { s.busy = false; }
 }, chain === '4663' ? 2500 : CHAINS[chain].every || Math.max(400, Math.min(CHAINS[chain].block / 2, 2000)));
 timer.unref?.();
}

// Quote assets learned from the chain: launchpads pair new tokens with more than ETH / stables (tokenized stocks on
// TheStonks / BaseStonk / o1 Stocks, ZORA and creator coins on Zora, VIRTUAL...). An existing token that is the other
// side of >= 3 new pools is a quote asset from then on (persisted); its USD price comes from quoteUsd() like any token.
const QUOTE_FILE = join(process.cwd(), '.cache', 'evm-quotes.json');
let learnedQuotes = {};
try { learnedQuotes = JSON.parse(readFileSync(QUOTE_FILE, 'utf8')) || {}; } catch { /* first run */ }
const pairSeen = new Map(); // chain:token -> Set(other side)
function noteUnquotedPool(chain, a, b) {
 for (const [x, y] of [[a, b], [b, a]]) {
  if (x === ZERO || learnedQuotes[chain]?.[x] || live[chain].has(x)) continue;
  const key = chain + ':' + x, set = pairSeen.get(key) || new Set();
  set.add(y); pairSeen.set(key, set);
  if (pairSeen.size > 5000) pairSeen.delete(pairSeen.keys().next().value);
  if (set.size >= 3) {
   (learnedQuotes[chain] ||= {})[x] = Date.now();
   pairSeen.delete(key);
   try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(QUOTE_FILE + '.tmp', JSON.stringify(learnedQuotes)); renameSync(QUOTE_FILE + '.tmp', QUOTE_FILE); } catch { /* memory only */ }
  }
 }
}
// Elysium launchpads also pair new tokens with KNTQ (Kinetiq; a pair asset in Ascend's docs). Priced by quoteUsd() like any token.
(learnedQuotes['99901'] ||= {})['0xe45a355d9e9cad2ad85f2d03e3ee3102a036acf0'] ||= 1;
const isQuoteToken = (chain, x) => x === ZERO || x === EVM_CHAINS[chain].wrapped || isNativeAlias(chain, x) || CHAINS[chain].stables.includes(x) || Boolean(learnedQuotes[chain]?.[x]);
function quoteSide(chain, a, b) {
 const isQuote = x => isQuoteToken(chain, x);
 if (isQuote(a) && !isQuote(b)) return {token: b, quote: a, tokenIs0: false};
 if (isQuote(b) && !isQuote(a)) return {token: a, quote: b, tokenIs0: true};
 return null;
}
// USD per quote/pair token: native, stables, else a DexScreener/Gecko price refreshed every minute (Robinhood stock
// tokens and launchpad tokens like ORBIO are used as Pons V2 pair tokens).
const pairPrices = new Map();
function quoteUsd(chain, quote) {
 if (quote === ZERO || quote === EVM_CHAINS[chain].wrapped || isNativeAlias(chain, quote)) return nativePrice[chain] ?? null;
 if (CHAINS[chain].stables.includes(quote)) return 1;
 const p = pairPrices.get(chain + ':' + quote);
 if (!p || Date.now() - p.time > 60000) {
  if (!p?.loading) { pairPrices.set(chain + ':' + quote, {...p, loading: true, time: p?.time || 0});
   tokenPricesUsd(chain, [quote]).then(m => {
    pairPrices.set(chain + ':' + quote, {price: m.get(quote)?.price ?? p?.price ?? null, time: Date.now()});
    // Prices that arrived after a pool/curve was first read: recompute their market caps now.
    const waiting = priceWaiters.get(chain + ':' + quote) || []; priceWaiters.delete(chain + ':' + quote);
    for (const fn of waiting) fn();
    if (waiting.length) onChange(chain);
   }).catch(() => pairPrices.set(chain + ':' + quote, {...p, loading: false, time: Date.now()})); }
 }
 return p?.price ?? null;
}
const priceWaiters = new Map();
const whenPriced = (chain, quote, fn) => { const k = chain + ':' + quote, list = priceWaiters.get(k) || priceWaiters.set(k, []).get(k); if (list.length < 500) list.push(fn); };
/** Pool side relative to a known token (Robinhood launches are often paired against stock tokens like AMD). */
const sideFor = (token, a, b) => a === token ? {token, quote: b, tokenIs0: true} : b === token ? {token, quote: a, tokenIs0: false} : null;
const poolCurrencies = (log, kind) => [addressAt(log.topics[kind === 'v4' ? 2 : 1]), addressAt(log.topics[kind === 'v4' ? 3 : 2])];
const decimalsOf = (chain, quote) => quote === ZERO || quote === EVM_CHAINS[chain].wrapped ? 18 : null;
const quoteDecimals = new Map();
async function decimalsFor(chain, quote) {
 const known = decimalsOf(chain, quote); if (known !== null) return known;
 const key = chain + ':' + quote;
 if (!quoteDecimals.has(key)) quoteDecimals.set(key, erc20(chain, quote, '0x313ce567').then(num).catch(() => { quoteDecimals.delete(key); return 18; }));
 return quoteDecimals.get(key);
}
const blankMarket = () => ({buyTxCount1h: '0', sellTxCount1h: '0', txCount1h: '0', volumeUsd1h: '0'});
function newItem(chain, token, fields) {
 return {chainIndex: chain, tokenAddress: token, tokenContractAddress: token, logoUrl: '', protocolLogo: null, bondingPercent: undefined, market: blankMarket(), tags: {}, social: {}, source: 'onchain', ...fields};
}
function attachBook(item, chain, {supply, creator, block, exclude}) {
 const book = new HolderBook({supply, creator, launchMark: block, sniperWindow: Math.max(1, Math.ceil(4000 / blockMs[chain])), exclude});
 book.decimals = item.decimals;
 Object.defineProperty(item, 'book', {value: book, enumerable: false, configurable: true});
 return book;
}

// ---- Launchpad identification ---------------------------------------------------------------------------
// Bankr launches are Doppler launches sent through the ERC-4337 EntryPoint v0.6 (with Bankr's paymaster).
const display = (name, item) => name === 'Doppler' && (item.viaEntryPoint === EP06 || item.chainIndex === '4663') ? 'Bankr' : name;
const uriBrand = uri => URI_BRANDS.find(([re]) => re.test(String(uri || '')))?.[1] || null;
/** Launchpad of a launch tx: known contracts > learned names > metadata host. Returns {name, factory}. */
function classify(chain, {tx, receipt, token, uri}) {
 const known = LAUNCHPADS[chain] || {};
 const emitters = [...new Set((receipt?.logs || []).map(l => l.address.toLowerCase()))].filter(a => a !== token);
 const to = String(tx?.to || '').toLowerCase();
 for (const a of [...emitters, to]) if (known[a]) return {name: known[a], factory: a};
 for (const a of [to, ...emitters]) if (!INFRA.has(a) && hookNames[chain + ':f:' + a] && factories[chain + ':' + a]?.seen !== 1) return {name: display(hookNames[chain + ':f:' + a], {viaEntryPoint: ENTRY_POINTS.has(to) && to}), factory: a};
 const brand = uriBrand(uri);
 if (brand) return {name: brand, factory: to && !ENTRY_POINTS.has(to) ? to : null};
 return null;
}
/** Candidate contracts for a Sourcify name lookup (tx target + emitters that announce the token). */
function candidates(chain, {tx, receipt, token}) {
 const needle = token.slice(2), out = new Set();
 const to = String(tx?.to || '').toLowerCase();
 if (to && !INFRA.has(to)) out.add(to);
 for (const l of receipt?.logs || []) {
  const a = l.address.toLowerCase();
  if (a === token || INFRA.has(a) || [TRANSFER, APPROVAL].includes(l.topics[0])) continue;
  if (l.data.toLowerCase().includes(needle) || l.topics.slice(1).some(x => x.includes(needle))) out.add(a);
 }
 return [...out].slice(0, 4);
}
/** Factory = first non-infra contract announcing the token with a non-ERC20 event (learned for backfill). */
function announcer(chain, receipt, token) {
 const needle = token.slice(2);
 return receipt?.logs.find(x => { const a = x.address.toLowerCase(); return a !== token && !INFRA.has(a) && ![TRANSFER, APPROVAL].includes(x.topics[0]) && (x.data.toLowerCase().includes(needle) || x.topics.slice(1).some(t => t.includes(needle))); }) || null;
}
/** Brand of a factory/launcher by its verified name or project domain (cached), or undefined while unknown. */
const factoryBrands = new Map();
export function factoryBrand(chain, address) {
 const key = chain + ':' + String(address).toLowerCase();
 if (!factoryBrands.has(key)) { factoryBrands.set(key, undefined); brandOf(chain, String(address).toLowerCase()).then(b => { factoryBrands.set(key, b || null); if (b) onChange(chain); }).catch(() => factoryBrands.set(key, null)); }
 return factoryBrands.get(key) || undefined;
}
async function nameFromSourcify(chain, item, list) {
 for (const a of list) {
  const brand = await brandOf(chain, a);
  if (brand) { learnFactory(chain, a, brand); if (!item.protocolName) { item.protocolName = display(brand, item); item.protocolId = 'factory:' + a; item.factory ||= a; onChange(chain); } return; }
 }
}

// ---- Token metadata (image, socials) ---------------------------------------------------------------------
// tokenURI() (Doppler/Lunch/LiquidityLauncher tokens) or a metadata/image URL inside the launch events
// (Long.xyz LaunchMetadata, Lunch V4TokenMeta, fobo.fun TokenLaunched, ...). DexScreener stays the fallback.
const URL_RE = /(ipfs:\/\/[A-Za-z0-9]{40,}[^\s"'\x00-\x1f]*|data:application\/json[^\x00-\x1f]{20,}|https?:\/\/[^\s"'\x00-\x1f]{8,})/g;
function urlsInLogs(receipt) {
 const out = [];
 for (const l of receipt?.logs || []) {
  if (l.data.length < 200) continue;
  const s = Buffer.from(l.data.slice(2), 'hex').toString('latin1');
  for (const m of s.matchAll(URL_RE)) out.push(m[1].replace(/[^\x20-\x7e]+$/g, ''));
 }
 return out;
}
// Pons tokens (V1 + V2) carry their own metadata: getTokenInfo() -> logo, description, socials (strings in the ABI blob).
const TOKEN_INFO = '0xabb1dc44';
function tokenInfo(hex) {
 if (!hex || hex.length < 130) return null;
 const urls = [...Buffer.from(hex.slice(2), 'hex').toString('latin1').matchAll(URL_RE)].map(m => m[1].replace(/[^ -~]+$/g, ''));
 if (!urls.length) return null;
 const x = urls.find(u => /(twitter|x)\.com\//i.test(u)), telegram = urls.find(u => /t\.me\//i.test(u));
 const website = urls.find(u => u !== urls[0] && u !== x && u !== telegram && !/discord|warpcast|farcaster/i.test(u));
 return {image: imageUrl(urls[0]), x, telegram, website};
}
function applyInfo(chain, item, info) {
 if (!info) return false;
 if (info.image && !item.logoUrl) item.logoUrl = info.image;
 item.social = {...item.social, ...Object.fromEntries(Object.entries({x: info.x, telegram: info.telegram, website: info.website}).filter(([, v]) => v))};
 onChange(chain);
 return Boolean(info.image);
}
const isImage = u => /\.(png|jpe?g|webp|gif|svg|avif)(\?|$)/i.test(u) || /\/(storage|avatars|images?)\/.+(logo|image|avatar)/i.test(u);
async function loadMeta(chain, item, receipt, uri) {
 try {
  if (!uri && applyInfo(chain, item, tokenInfo(await erc20(chain, item.tokenAddress, TOKEN_INFO).catch(() => null)))) return;
  const fromLogs = uri ? [] : urlsInLogs(receipt);
  if (!uri) uri = fromLogs.find(u => !isImage(u) && /^(ipfs|data:|https?:\/\/.+(json|meta|ipfs))/i.test(u)) || '';
  const directImage = fromLogs.find(isImage);
  item.metadataUri = uri || undefined;
  const meta = uri ? await fetchTokenMeta(uri) : null;
  const image = meta?.image || (directImage ? imageUrl(directImage) : '');
  if (image) item.logoUrl = image;
  if (meta) item.social = {...item.social, ...Object.fromEntries(Object.entries({x: meta.x, telegram: meta.telegram, website: meta.website}).filter(([, v]) => v))};
  if (!item.protocolName) { const brand = uriBrand(uri) || uriBrand(meta?.website); if (brand) { item.protocolName = brand; item.protocolId = 'uri:' + brand.toLowerCase(); } }
  if (image || meta) onChange(chain);
  // Metadata hosts sometimes answer a few seconds after the launch: one retry.
  if (!image && uri && !item.metaRetried) { item.metaRetried = true; setTimeout(() => loadMeta(chain, item, null, uri), 15000); return; }
 } catch { /* DexScreener fallback */ }
 if (!item.logoUrl) wantImage(chain, item.tokenAddress);
}

// ---- New pools -------------------------------------------------------------------------------------------
async function onCreate(chain, log, head, headTime) {
 const kind = log.topics[0] === T.initialize ? 'v4' : log.topics[0] === T.poolCreated ? 'v3' : 'v2';
 const [c0, c1] = poolCurrencies(log, kind);
 const side = quoteSide(chain, c0, c1) || (live[chain].has(c0) ? sideFor(c0, c0, c1) : live[chain].has(c1) ? sideFor(c1, c0, c1) : null);
 if (!side) { noteUnquotedPool(chain, c0, c1); return; }
 const block = num(log.blockNumber);
 const existing = live[chain].get(side.token);
 if (existing) { if (!existing.pooled && existing.book) await trackPool(chain, existing, log, kind, side, block); return; }
 if (pending[chain].has(side.token)) return;
 pending[chain].add(side.token);
 try {
  // Launched in this block? (contract code absent one block earlier). Existing tokens getting a new pool are skipped.
  const before = await call(chain, 'eth_getCode', [side.token, '0x' + (block - 1).toString(16)]);
  if (before !== '0x') return;
  await launch(chain, side.token, block, log.transactionHash, head, headTime);
 } finally { pending[chain].delete(side.token); }
}
/** Pool of a tracked token: price, swaps -> MC/B/S/volume. A curve token whose pool appears later graduated. */
async function trackPool(chain, item, log, kind, side, block) {
 const id = kind === 'v4' ? log.topics[1] : kind === 'v3' ? ('0x' + word(log.data, 1).slice(26)).toLowerCase() : ('0x' + word(log.data, 0).slice(26)).toLowerCase();
 if (pools[chain].has(id)) return;
 item.pooled = true;
 const wasCurve = item.venue === 'Bonding curve';
 item.venue = CHAINS[chain].factories?.[log.address.toLowerCase()] || (kind === 'v4' ? 'Uniswap V4' : kind === 'v3' ? 'Uniswap V3' : 'Uniswap V2');
 const qDec = await decimalsFor(chain, side.quote);
 const pool = {id, kind, chain, token: side.token, quote: side.quote, tokenIs0: side.tokenIs0, decimals: item.decimals, quoteDecimals: qDec, supply: item.supply, item, ...(kind === 'v4' ? {manager: log.address.toLowerCase()} : {})};
 item.quoteTokenAddress = side.quote === ZERO ? EVM_CHAINS[chain].wrapped : side.quote;
 item.poolRef = {id, kind, quote: side.quote, tokenIs0: side.tokenIs0, quoteDecimals: qDec, ...(kind === 'v4' ? {manager: log.address.toLowerCase()} : {})};
 const byManager = kind === 'v4' && MANAGER_NAMES[chain]?.[log.address.toLowerCase()];
 if (byManager && (!item.protocolName || GENERIC.test(item.protocolName))) { item.protocolName = byManager; item.protocolId = 'pm:' + log.address.toLowerCase(); }
 if (kind === 'v4') priceFromSqrt(pool, BigInt(word(log.data, 3)));
 if (kind === 'v4' && pool.lastPrice && (PRICE_LINE[item.protocolName] || (PRICE_PROGRESS[chain] && DIRECT.test(item.protocolName || '')))) {
  pool.openPrice = item.poolRef.openPrice = pool.lastPrice; item.launchPool = true; item.priceProgress = true;
  if (PRICE_LINE[item.protocolName]) { pool.lineMultiple = PRICE_LINE[item.protocolName]; item.priceLine = true; }
 }
 if (kind === 'v3') await call(chain, 'eth_call', [{to: id, data: '0x3850c7bd'}, 'latest']).then(h => priceFromSqrt(pool, BigInt(word(h, 0)))).catch(() => {});
 else if (kind === 'v2') await call(chain, 'eth_call', [{to: id, data: '0x0902f1ac'}, 'latest']).then(h => {
  const r0 = BigInt(word(h, 0)), r1 = BigInt(word(h, 1)), token = Number(pool.tokenIs0 ? r0 : r1) / 10 ** pool.decimals, quote = Number(pool.tokenIs0 ? r1 : r0) / 10 ** qDec;
  if (token > 0) setPrice(pool, quote / token);
 }).catch(() => {});
 item.book?.exclude.add(kind === 'v4' ? log.address.toLowerCase() : id);
 pools[chain].set(id, pool);
 // Graduation heuristic for curve launchpads without a migration event of their own (not Pons, not direct launchpads):
 // the pool appears well after the launch block.
 if (wasCurve && !item.curve && !DIRECT.test(item.protocolName || '') && item.createdBlock && (block - item.createdBlock) * blockMs[chain] > 60000) markGraduated(chain, item.tokenAddress, Date.now(), item.venue);
 onChange(chain);
}

// ---- Curve launchpads: every token contract born in a block, found from its first mint -------------------
// Mint logs of brand-new contracts are read with an address-less filter (drpc allows it; publicnode doesn't).
const MINT_RPC = {'8453': 'https://base.drpc.org', '1': 'https://eth.drpc.org', '56': 'https://bsc.drpc.org', '4663': null, '99901': 'https://rpc.elysium.kinetiq.xyz'};
const mintUrl = chain => process.env[`${EVM_CHAINS[chain].key.toUpperCase()}_MINT_RPC`] || MINT_RPC[chain] || rpcUrl(chain);
const mintCall = (chain, method, params) => rpc(mintUrl(chain), method, params);
const ZERO_TOPIC = '0x' + '0'.repeat(64);
const mintState = {};
export function touchMintScan(chain) {
 if (!CHAINS[chain] || mintState[chain]) return;
 const s = mintState[chain] = {next: null, busy: false};
 const timer = setInterval(async () => {
  if (Date.now() - (demand[chain] || 0) > IDLE_STOP) { clearInterval(timer); delete mintState[chain]; return; }
  if (s.busy) return;
  s.busy = true;
  try {
   const latest = await mintCall(chain, 'eth_getBlockByNumber', ['latest', false]), head = num(latest.number), headTime = num(latest.timestamp) * 1000;
   const from = s.next ?? head - Math.min(chain === '4663' ? 1200 : 60, Math.round(120000 / blockMs[chain]));
   if (from > head) return;
   const to = Math.min(head, from + (chain === '4663' ? 2000 : 100));
   const logs = await mintCall(chain, 'eth_getLogs', [{fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16), topics: [TRANSFER, ZERO_TOPIC]}]);
   const firsts = new Map();
   for (const l of logs) { const a = l.address.toLowerCase(); if (l.topics.length === 3 && !firsts.has(a) && !live[chain].has(a) && !pending[chain].has(a)) firsts.set(a, l); }
   await Promise.all([...firsts.values()].map(l => onMint(chain, l, head, headTime).catch(() => {})));
   s.next = to + 1;
  } catch { /* retry next tick */ } finally { s.busy = false; }
 }, chain === '4663' ? 1000 : Math.max(400, Math.min(CHAINS[chain].block, 2000)));
 timer.unref?.();
}
async function onMint(chain, log, head, headTime) {
 const token = log.address.toLowerCase(), block = num(log.blockNumber);
 if (pending[chain].has(token)) return;
 pending[chain].add(token);
 try {
  const before = await call(chain, 'eth_getCode', [token, '0x' + (block - 1).toString(16)]);
  if (before !== '0x') return; // not born in this block
  await launch(chain, token, block, log.transactionHash, head, headTime);
 } finally { pending[chain].delete(token); }
}
/** A token born at `block` in tx `hash`: metadata, launchpad, curve/pool, holders. */
async function launch(chain, token, block, hash, head, headTime) {
 const [dec, sym, name, supply, receipt, tx, uriHex] = await Promise.all([erc20(chain, token, '0x313ce567'), erc20(chain, token, '0x95d89b41').catch(() => '0x'), erc20(chain, token, '0x06fdde03').catch(() => '0x'),
  erc20(chain, token, '0x18160ddd'), call(chain, 'eth_getTransactionReceipt', [hash]), call(chain, 'eth_getTransactionByHash', [hash]).catch(() => null), erc20(chain, token, '0x3c130d90').catch(() => '0x')]);
 const uri = text(uriHex);
 const decimals = num(dec), symbol = text(sym);
 if (!Number.isInteger(decimals) || decimals > 36 || !symbol || /(^|-)LP$|UNI-V2|Cake-LP|SLP|^[a-z]?LP-/i.test(symbol) || /liquidity|vault|staked|wrapped|receipt/i.test(text(name))) return;
 if (live[chain].has(token)) return;
 const viaEntryPoint = tx && ENTRY_POINTS.has(String(tx.to).toLowerCase()) ? String(tx.to).toLowerCase() : false;
 const creator = tx && !viaEntryPoint ? tx.from.toLowerCase() : undefined;
 const ann = announcer(chain, receipt, token);
 if (ann) rememberFactory(chain, ann.address.toLowerCase(), ann, token.slice(2));
 const lp = classify(chain, {tx, receipt, token, uri});
 const item = newItem(chain, token, {viaEntryPoint, venue: 'Bonding curve', name: text(name) || symbol, symbol, decimals, supply: Number(BigInt(supply)) / 10 ** decimals,
  createdTimestamp: timeOf(chain, block, head, headTime), createdBlock: block, quoteTokenAddress: EVM_CHAINS[chain].wrapped, creatorAddress: creator,
  factory: lp?.factory || ann?.address.toLowerCase() || String(tx?.to || '').toLowerCase() || undefined, protocolName: lp?.name || '', protocolId: lp ? 'factory:' + (lp.factory || lp.name) : ''});
 const book = attachBook(item, chain, {supply: item.supply, creator, block, exclude: [ZERO, token, item.factory, ...managersOf(chain)]});
 // Pons V2 curve announced in the same tx.
 for (const l of receipt.logs) if (PONS[chain] && l.address.toLowerCase() === PONS[chain].factory && l.topics[0] === T.ponsLaunched && addressAt(l.topics[1]) === token) attachCurve(chain, item, l);
 live[chain].set(token, item);
 // Transfers already made since the launch block, before this token was tracked.
 const past = await call(chain, 'eth_getLogs', [{address: token, fromBlock: '0x' + block.toString(16), toBlock: '0x' + head.toString(16), topics: [TRANSFER]}]).catch(() => []);
 for (const l of past) applyTransfer(item, l);
 if (!past.length) item.tags = {...item.tags, ...book.stats()};
 // A DEX pool created in the launch tx (Doppler/Bankr/Long.xyz/Lunch/fobo/Clanker/Zora...): trades start right away.
 for (const l of receipt.logs) {
  if (![T.initialize, T.poolCreated, T.pairCreated].includes(l.topics[0])) continue;
  const kind = l.topics[0] === T.initialize ? 'v4' : l.topics[0] === T.poolCreated ? 'v3' : 'v2';
  const side = sideFor(token, ...poolCurrencies(l, kind));
  if (!side) continue;
  const hook = kind === 'v4' ? ('0x' + word(l.data, 2).slice(26)).toLowerCase() : null;
  if (hook && hook !== ZERO) { item.hook = hook; book.exclude.add(hook); if (!item.protocolName) labelHook(chain, hook, item); }
  await trackPool(chain, item, l, kind, side, block).catch(() => {});
  // Swaps inside the launch tx (dev buy): price from the last one (the pool's swap poll may not include this block yet).
  const pool = kind === 'v4' && pools[chain].get(l.topics[1]), lastSwap = pool && receipt.logs.filter(x => x.topics[0] === T.swapV4 && x.topics[1] === l.topics[1]).pop();
  if (lastSwap) priceFromSqrt(pool, BigInt(word(lastSwap.data, 2)));
 }
 if (item.curve) refreshCurve(chain, item);
 onChange(chain);
 if (!flapMeta(chain, item, receipt)) loadMeta(chain, item, receipt, uri);
 identify(chain, item);
 if (!item.protocolName) nameFromSourcify(chain, item, candidates(chain, {tx, receipt, token}));
}
/** Launchpad name + image from the launchpad's own API (Zora coins, Clanker deployments); DexScreener covers the rest. */
async function identify(chain, item) {
 if (chain !== '8453' && chain !== '1') return;
 try {
  if (chain === '8453') {
   const headers = process.env.ZORA_API_KEY ? {'api-key': process.env.ZORA_API_KEY} : {};
   const coin = (await (await fetch(`https://api-sdk.zora.engineering/coin?address=${item.tokenAddress}&chain=8453`, {headers, signal: AbortSignal.timeout(6000)})).json()).zora20Token;
   if (coin?.address?.toLowerCase() === item.tokenAddress) {
    const media = coin.mediaContent?.previewImage;
    if (item.hook) learnHook(chain, item.hook, 'Zora');
    Object.assign(item, {protocolName: 'Zora', protocolId: 'zora', logoUrl: item.logoUrl || media?.small || media?.medium || '', name: coin.name || item.name, creatorAddress: coin.creatorAddress || item.creatorAddress});
    onChange(chain); return;
   }
  }
  const rows = (await (await fetch(`https://www.clanker.world/api/tokens?q=${item.tokenAddress}`, {signal: AbortSignal.timeout(6000)})).json()).data || [];
  const t = rows.find(r => String(r.contract_address).toLowerCase() === item.tokenAddress);
  if (t) { if (item.hook) learnHook(chain, item.hook, 'Clanker'); Object.assign(item, {protocolName: 'Clanker', protocolId: 'clanker', logoUrl: item.logoUrl || t.img_url || '', creatorAddress: t.msg_sender || item.creatorAddress}); onChange(chain); return; }
 } catch { /* DexScreener fallback still runs */ }
 // Launchpad APIs index a few seconds after the chain: one retry.
 if (!item.protocolName && !item.identifyRetried) { item.identifyRetried = true; setTimeout(() => identify(chain, item), 6000); }
}

// ---- Prices / trades -------------------------------------------------------------------------------------
function setPrice(pool, priceInQuote) {
 const q = quoteUsd(pool.chain, pool.quote);
 if (!Number.isFinite(priceInQuote) || priceInQuote <= 0 || !(pool.supply > 0)) return;
 pool.lastPrice = priceInQuote;
 if (!q) { whenPriced(pool.chain, pool.quote, () => setPrice(pool, pool.lastPrice)); return; }
 pool.item.market.marketCapUsd = String(priceInQuote * q * pool.supply);
 if (pool.openPrice) {
  const progress = pool.lineMultiple ? 100 * Math.log(priceInQuote / pool.openPrice) / Math.log(pool.lineMultiple) : 100 * (1 - Math.sqrt(pool.openPrice / priceInQuote));
  pool.item.bondingPercent = Math.max(0, Math.min(100, progress)).toFixed(1).replace(/\.0$/, '');
  // Graduates the moment the price crosses the line, whichever path set it (swap, history replay, late quote price);
  // stays graduated if it falls back.
  if (progress >= (pool.lineMultiple ? 100 : PRICE_DONE)) markGraduated(pool.chain, pool.token, pool.swapTime || Date.now(), pool.item.venue || 'Uniswap V4');
 }
 pool.item.priceUsd = String(priceInQuote * q);
}
function priceFromSqrt(pool, sqrt) {
 if (sqrt === 0n) return;
 const p01 = (Number(sqrt) / 2 ** 96) ** 2 * 10 ** ((pool.tokenIs0 ? pool.decimals : pool.quoteDecimals) - (pool.tokenIs0 ? pool.quoteDecimals : pool.decimals));
 setPrice(pool, pool.tokenIs0 ? p01 : 1 / p01);
}
// Recent trades per token (for the token page's Trades tab and on-chain candles).
const TRADES_KEEP = 200; // The Trades tab shows 100; 400 per token across hundreds of tokens filled the heap.
/** What this stream holds in memory, for the periodic memory log. */
export function evmMemoryStats() {
 let tokens = 0, trades = 0, wallets = 0;
 for (const map of Object.values(live)) for (const item of map.values()) { tokens++; trades += item.trades?.length || 0; wallets += item.book?.balances.size || 0; }
 return {tokens, trades, wallets};
}
// Swap deltas are signed (negative on one side of every pool trade): buys and sells both get a price.
export const tradePrice = (usd, tokenAmount) => usd !== null && tokenAmount ? usd / Math.abs(tokenAmount) : null;
function trade(chain, item, buy, quoteAmount, tokenAmount, quote, log, wallet, headTime, head) {
 const m = item.market, q = quoteUsd(chain, quote);
 m[buy ? 'buyTxCount1h' : 'sellTxCount1h'] = String(Number(m[buy ? 'buyTxCount1h' : 'sellTxCount1h'] || 0) + 1);
 m.txCount1h = String(Number(m.txCount1h || 0) + 1);
 const usd = q ? Math.abs(quoteAmount) * q : null;
 if (usd !== null) m.volumeUsd1h = String(Number(m.volumeUsd1h || 0) + usd);
 if (!log) return;
 const list = item.trades || Object.defineProperty(item, 'trades', {value: [], enumerable: false, writable: true}).trades;
 const time = head ? Number(timeOf(chain, num(log.blockNumber), head, headTime)) : Date.now();
 const price = tradePrice(usd, tokenAmount);
 list.push({time, buy, usd, tokens: Math.abs(tokenAmount), price, wallet: wallet || null, tx: log.transactionHash, id: log.transactionHash + ':' + num(log.logIndex)});
 if (list.length > TRADES_KEEP) list.splice(0, list.length - TRADES_KEEP);
}
// Holder stats (sorting every balance) are recomputed at most once per second per token, not per transfer: tokens
// airdropped to hundreds of wallets have thousands of transfers in their history.
const statsDirty = new Set();
function applyTransfer(item, log) {
 if (!item?.book || log.topics.length !== 3 || log.data === '0x') return;
 const value = Number(BigInt(log.data)) / 10 ** item.book.decimals, block = num(log.blockNumber);
 const from = addressAt(log.topics[1]);
 item.book.apply(from, -value, block); item.book.apply(addressAt(log.topics[2]), value, block, from === ZERO);
 statsDirty.add(item);
}
setInterval(() => {
 if (!statsDirty.size) return;
 const chains = new Set();
 for (const item of statsDirty) { if (item.book) { item.tags = {...item.tags, ...item.book.stats()}; chains.add(item.chainIndex); } }
 statsDirty.clear();
 for (const chain of chains) onChange(chain);
}, 1000).unref?.();
function onActivity(chain, log, head, headTime) {
 if (log.transfer) { applyTransfer(live[chain].get(log.address.toLowerCase()), log); return; }
 if (log.pons) { onPons(chain, log, head, headTime); return; }
 if (log.flap) { onFlap(chain, log, head, headTime); return; }
 if (log.livo) { onLivo(chain, log, head, headTime); return; }
 if (log.poolGrad) { const item = pools[chain].get(log.topics[1])?.item; if (item) markGraduated(chain, item.tokenAddress, head ? Number(timeOf(chain, num(log.blockNumber), head, headTime)) : Date.now(), item.venue || 'Uniswap V4'); return; }
 const topic = log.topics[0];
 if (topic === T.curveBuy || topic === T.curveSell) {
  const item = curves[chain].get(log.address.toLowerCase());
  if (!item?.curve) return;
  const [a, b] = decodeAbiParameters([{type: 'uint256'}, {type: 'uint256'}], log.data);
  const buy = topic === T.curveBuy, c = item.curve;
  // CurveBuy: (quoteIn, tokensOut, fees...), CurveSell: (tokensIn, quoteOut, fees...).
  const quote = Number(buy ? a : b) / 10 ** c.pairDecimals, tokens = Number(buy ? b : a) / 10 ** item.decimals;
  trade(chain, item, buy, quote, tokens, c.pair, log, addressAt(log.topics[1]), headTime, head);
  refreshCurve(chain, item);
  onChange(chain);
  return;
 }
 const pool = pools[chain].get(topic === T.swapV4 ? log.topics[1] : log.address.toLowerCase());
 if (!pool) return;
 const q = 10 ** pool.quoteDecimals, d = 10 ** pool.decimals;
 if (topic === T.swapV4) {
  // V4 deltas are from the swapper's side: negative = paid in. Buying the token = paying the quote.
  const [a0, a1, sqrt] = decodeAbiParameters([{type: 'int128'}, {type: 'int128'}, {type: 'uint160'}], log.data);
  const quote = pool.tokenIs0 ? a1 : a0, token = pool.tokenIs0 ? a0 : a1;
  pool.swapTime = head ? Number(timeOf(chain, num(log.blockNumber), head, headTime)) : Date.now();
  priceFromSqrt(pool, sqrt); trade(chain, pool.item, quote < 0n, Number(quote) / q, Number(token) / d, pool.quote, log, null, headTime, head);
 } else if (topic === T.swapV3) {
  // V3 amounts are from the pool's side: positive = received by the pool.
  const [a0, a1, sqrt] = decodeAbiParameters([{type: 'int256'}, {type: 'int256'}, {type: 'uint160'}], log.data);
  const quote = pool.tokenIs0 ? a1 : a0, token = pool.tokenIs0 ? a0 : a1;
  priceFromSqrt(pool, sqrt); trade(chain, pool.item, quote > 0n, Number(quote) / q, Number(token) / d, pool.quote, log, addressAt(log.topics[2]), headTime, head);
 } else if (topic === T.initV3) {
  priceFromSqrt(pool, BigInt(word(log.data, 0)));
 } else if (topic === T.swapV2) {
  const [in0, in1, out0, out1] = decodeAbiParameters([{type: 'uint256'}, {type: 'uint256'}, {type: 'uint256'}, {type: 'uint256'}], log.data);
  const quoteIn = pool.tokenIs0 ? in1 : in0, quoteOut = pool.tokenIs0 ? out1 : out0, tokenIn = pool.tokenIs0 ? in0 : in1, tokenOut = pool.tokenIs0 ? out0 : out1;
  const buy = quoteIn > 0n;
  trade(chain, pool.item, buy, Number(buy ? quoteIn : quoteOut) / q, Number(buy ? tokenOut : tokenIn) / d, pool.quote, log, addressAt(log.topics[2]), headTime, head);
 } else if (topic === T.sync) {
  const [r0, r1] = decodeAbiParameters([{type: 'uint112'}, {type: 'uint112'}], log.data);
  const token = Number(pool.tokenIs0 ? r0 : r1) / d, quote = Number(pool.tokenIs0 ? r1 : r0) / q;
  if (token > 0) setPrice(pool, quote / token);
 }
 onChange(chain);
}

// ---- Pons V2 bonding curves -----------------------------------------------------------------------------
// TokenLaunched(token, curve, deployer, pairToken, launchConfigId, graduationThreshold). The curve's getReserves()
// returns (quote incl. a virtual "phantom" reserve, token). Real quote = reserve - phantom; bonding % = real quote /
// graduation threshold. phantom = pairTokenEconomics(pair).phantomQuote, or 40% of the threshold (native pairs return
// zeros there; 1.68 ETH phantom / 4.2 ETH threshold verified on live curves). PoolGraduated = real migration.
const economics = new Map();
async function phantomRatio(chain, pair) {
 const key = chain + ':' + pair;
 if (!economics.has(key)) economics.set(key, call(chain, 'eth_call', [{to: PONS[chain].factory, data: t('pairTokenEconomics(address)').slice(0, 10) + pair.slice(2).padStart(64, '0')}, 'latest'])
  .then(h => { const p = BigInt(word(h, 0)), g = BigInt(word(h, 1)); return p > 0n && g > 0n ? Number(p) / Number(g) : 0.4; }).catch(() => { economics.delete(key); return 0.4; }));
 return economics.get(key);
}
function attachCurve(chain, item, log) {
 const curve = addressAt(log.topics[2]), pair = ('0x' + word(log.data, 0).slice(26)).toLowerCase(), threshold = BigInt(word(log.data, 2));
 item.curve = {address: curve, pair, thresholdRaw: threshold.toString(), pairDecimals: 18, deployer: addressAt(log.topics[3])};
 item.venue = 'Bonding curve';
 item.quoteTokenAddress = pair === ZERO ? EVM_CHAINS[chain].wrapped : pair;
 if (!item.protocolName) { item.protocolName = PONS[chain].name; item.protocolId = 'factory:' + PONS[chain].factory; }
 item.factory = PONS[chain].factory;
 item.book?.exclude.add(curve);
 curves[chain].set(curve, item);
 decimalsFor(chain, pair).then(d => { item.curve.pairDecimals = d; });
}
const curveTimers = new Map();
function refreshCurve(chain, item) {
 const key = chain + item.tokenAddress;
 if (curveTimers.has(key)) return;
 curveTimers.set(key, setTimeout(async () => {
  curveTimers.delete(key);
  const c = item.curve; if (!c) return;
  try {
   const [h, ratio, pairDecimals] = await Promise.all([call(chain, 'eth_call', [{to: c.address, data: '0x0902f1ac'}, 'latest']), phantomRatio(chain, c.pair), decimalsFor(chain, c.pair)]);
   c.pairDecimals = pairDecimals;
   const rq = Number(BigInt(word(h, 0))) / 10 ** pairDecimals, rt = Number(BigInt(word(h, 1))) / 10 ** item.decimals, threshold = Number(BigInt(c.thresholdRaw)) / 10 ** pairDecimals;
   if (rt > 0 && threshold > 0) {
    const q = quoteUsd(chain, c.pair);
    if (q && item.supply > 0) { item.market.marketCapUsd = String(rq / rt * q * item.supply); item.priceUsd = String(rq / rt * q); }
    else if (!q) whenPriced(chain, c.pair, () => refreshCurve(chain, item));
    item.bondingPercent = String(Math.max(0, Math.min(100, (rq - threshold * ratio) / threshold * 100)));
    onChange(chain);
   }
  } catch { /* next trade retries */ }
 }, 400));
}
function onPons(chain, log, head, headTime) {
 const token = addressAt(log.topics[1]);
 if (log.topics[0] === T.ponsGraduated) {
  const item = live[chain].get(token);
  if (item) { item.venue = 'Uniswap V4'; item.bondingPercent = '100'; markGraduated(chain, token, Number(timeOf(chain, num(log.blockNumber), head, headTime)), 'Uniswap V4'); }
  return;
 }
 const item = live[chain].get(token);
 if (item && !item.curve) { attachCurve(chain, item, log); refreshCurve(chain, item); }
}

// ---- Flap (BSC) -----------------------------------------------------------------------------------------
// TokenBought/TokenSold(ts, token, trader, tokenAmount, quoteAmount, fee, postPrice): postPrice = quote per token x 1e18
// (BNB for native launches). FlapTokenProgressChanged(token, progress x 1e18) = bonding share. LaunchedToDEX = graduation.
const ABI_TRADE = ['uint256', 'address', 'address', 'uint256', 'uint256', 'uint256', 'uint256'].map(type => ({type}));
// Flap curves launched before the stream started (or outside the 24h backfill) still trade and approach
// graduation: a trade or progress event of an unknown Flap token reads its state (getTokenV7, at most once per token
// per 2 min) and a curve at >= FINAL_STRETCH % is adopted as a card, so Final Stretch shows Flap like it shows four.meme.
// ---- Livo curves ----------------------------------------------------------------------------------------
// TokenLaunched(token, graduationThreshold, maxExcess); buys/sells refresh getTokenState(token) -> ethCollected / threshold
// = bonding %; TokenGraduated = real migration. Unknown tokens (launched before the stream) are adopted at >= FINAL_STRETCH.
const livoThreshold = new Map(), livoChecked = new Map();
const LIVO_STATE = t('getTokenState(address)').slice(0, 10);
async function livoState(chain, token) {
 const h = await call(chain, 'eth_call', [{to: LIVO[chain], data: LIVO_STATE + token.slice(2).padStart(64, '0')}, 'latest']);
 return {eth: Number(BigInt(word(h, 0))), graduated: BigInt(word(h, 2)) === 1n};
}
async function refreshLivo(chain, token) {
 if (Date.now() - (livoChecked.get(chain + token) || 0) < 5000) return;
 livoChecked.set(chain + token, Date.now());
 if (livoChecked.size > 5000) livoChecked.delete(livoChecked.keys().next().value);
 try {
  const st = await livoState(chain, token), threshold = livoThreshold.get(chain + token) || LIVO_THRESHOLD;
  const progress = Math.max(0, Math.min(100, st.eth / threshold * 100));
  let item = live[chain].get(token);
  if (!item && !st.graduated && progress >= FINAL_STRETCH) {
   const [dec, sym, name, supply] = await Promise.all([erc20(chain, token, '0x313ce567'), erc20(chain, token, '0x95d89b41').catch(() => '0x'), erc20(chain, token, '0x06fdde03').catch(() => '0x'), erc20(chain, token, '0x18160ddd')]);
   const decimals = num(dec), symbol = text(sym);
   if (!Number.isInteger(decimals) || !symbol || live[chain].has(token)) return;
   item = newItem(chain, token, {venue: 'Bonding curve', name: text(name) || symbol, symbol, decimals, supply: Number(BigInt(supply)) / 10 ** decimals, quoteTokenAddress: EVM_CHAINS[chain].wrapped,
    factory: LIVO[chain], protocolName: 'Livo', protocolId: 'factory:' + LIVO[chain], adopted: true});
   live[chain].set(token, item);
   loadMeta(chain, item, null, '');
  }
  if (!item) return;
  item.livo = true; item.venue = st.graduated ? item.venue : 'Bonding curve';
  if (!item.protocolName) { item.protocolName = 'Livo'; item.protocolId = 'factory:' + LIVO[chain]; }
  item.bondingPercent = String(st.graduated ? 100 : progress);
  onChange(chain);
 } catch { /* next trade retries */ }
}
function onLivo(chain, log, head, headTime) {
 const token = addressAt(log.topics[1]), topic = log.topics[0];
 if (topic === T.livoLaunched) { livoThreshold.set(chain + token, Number(BigInt(word(log.data, 0)))); const item = live[chain].get(token); if (item) { item.livo = true; item.protocolName ||= 'Livo'; item.venue = 'Bonding curve'; } return; }
 if (topic === T.livoGraduated) {
  const item = live[chain].get(token);
  if (item) { item.livo = true; item.bondingPercent = '100'; markGraduated(chain, token, Number(timeOf(chain, num(log.blockNumber), head, headTime)), 'Uniswap'); }
  return;
 }
 refreshLivo(chain, token);
}
const flapChecked = new Map();
const GET_TOKEN_V7 = t('getTokenV7(address)').slice(0, 10);
async function adoptFlap(chain, token) {
 if (live[chain].has(token) || Date.now() - (flapChecked.get(token) || 0) < 120000) return;
 flapChecked.set(token, Date.now());
 if (flapChecked.size > 5000) flapChecked.delete(flapChecked.keys().next().value);
 try {
  const st = await call(chain, 'eth_call', [{to: FLAP[chain], data: GET_TOKEN_V7 + token.slice(2).padStart(64, '0')}, 'latest']);
  // (status, reserve, circulatingSupply, price, tokenVersion, r, h, k, dexSupplyThresh, quoteToken, ..., pool @13, progress @14)
  const status = Number(BigInt(word(st, 0))), price = Number(BigInt(word(st, 3))) / 1e18, quote = ('0x' + word(st, 9).slice(26)).toLowerCase(), progress = Number(BigInt(word(st, 14))) / 1e16;
  if (status !== 1 || !(progress >= FINAL_STRETCH && progress < 100) || live[chain].has(token)) return;
  const [dec, sym, name, supply, meta] = await Promise.all([erc20(chain, token, '0x313ce567'), erc20(chain, token, '0x95d89b41').catch(() => '0x'), erc20(chain, token, '0x06fdde03').catch(() => '0x'), erc20(chain, token, '0x18160ddd'), erc20(chain, token, '0x67605787').catch(() => '0x')]);
  const decimals = num(dec), symbol = text(sym);
  if (!Number.isInteger(decimals) || !symbol) return;
  const item = newItem(chain, token, {venue: 'Bonding curve', name: text(name) || symbol, symbol, decimals, supply: Number(BigInt(supply)) / 10 ** decimals, quoteTokenAddress: quote === ZERO ? EVM_CHAINS[chain].wrapped : quote,
   factory: FLAP[chain], protocolName: 'Flap', protocolId: 'factory:' + FLAP[chain], bondingPercent: String(progress), adopted: true});
  item.flap = true; item.flapQuote = quote === ZERO ? undefined : quote;
  const q = quoteUsd(chain, quote);
  if (q && price > 0 && item.supply > 0) { item.market.marketCapUsd = String(price * q * item.supply); item.priceUsd = String(price * q); }
  live[chain].set(token, item);
  const cid = text(meta).match(/(Qm[1-9A-HJ-NP-Za-km-z]{44}|baf[a-z2-7]{50,})/)?.[1];
  if (cid) loadMetaFromUri(chain, item, 'ipfs://' + cid);
  onChange(chain);
 } catch { /* next event retries after the cooldown */ }
}
function onFlap(chain, log, head, headTime) {
 const topic = log.topics[0];
 if (topic === T.flapProgress) {
  const [token, progress] = decodeAbiParameters([{type: 'address'}, {type: 'uint256'}], log.data);
  const item = live[chain].get(token.toLowerCase());
  if (item) { item.flap = true; item.bondingPercent = String(Math.min(100, Number(progress) / 1e16)); onChange(chain); }
  else if (Number(progress) / 1e16 >= FINAL_STRETCH) adoptFlap(chain, token.toLowerCase());
  return;
 }
 if (topic === T.flapDex) {
  const [token] = decodeAbiParameters([{type: 'address'}, {type: 'address'}, {type: 'uint256'}, {type: 'uint256'}], log.data);
  const item = live[chain].get(token.toLowerCase());
  if (item) { item.venue = 'PancakeSwap'; item.bondingPercent = '100'; markGraduated(chain, item.tokenAddress, Number(timeOf(chain, num(log.blockNumber), head, headTime)), 'PancakeSwap'); }
  return;
 }
 const [, token, trader, amount, quoteAmount, , postPrice] = decodeAbiParameters(ABI_TRADE, log.data);
 const item = live[chain].get(token.toLowerCase());
 if (!item) { adoptFlap(chain, token.toLowerCase()); return; }
 item.flap = true; item.venue = item.venue === 'PancakeSwap' ? item.venue : 'Bonding curve';
 // The quote token is not always 18 decimals (BSC's Binance-Peg DOGE has 8): assuming 18 drew prices 1e10 too low.
 const quote = item.flapQuote || ZERO;
 decimalsFor(chain, quote).then(qDec => trade(chain, item, topic === T.flapBought, Number(quoteAmount) / 10 ** qDec, Number(amount) / 1e18, quote, log, trader.toLowerCase(), headTime, head));
 const q = quoteUsd(chain, quote), price = Number(postPrice) / 1e18;
 if (q && price > 0 && item.supply > 0) { item.market.marketCapUsd = String(price * q * item.supply); item.priceUsd = String(price * q); }
 onChange(chain);
}
/** Flap TokenCreated carries the metadata CID (image, socials) as its last string. */
function flapMeta(chain, item, receipt) {
 const l = receipt?.logs.find(x => FLAP[chain] && x.address.toLowerCase() === FLAP[chain] && x.topics[0] === T.flapCreated);
 if (!l) return false;
 try {
  const v = decodeAbiParameters(['uint256', 'address', 'uint256', 'address', 'string', 'string', 'string'].map(type => ({type})), l.data);
  item.flap = true;
  const meta = String(v[6] || '').trim();
  if (meta) { loadMetaFromUri(chain, item, /^(ipfs|https?):/.test(meta) ? meta : 'ipfs://' + meta); return true; }
 } catch { /* other overload */ }
 return false;
}

// ---- Logos: DexScreener indexes new pools within seconds; batched (30 tokens) per chain --------------------
const imageQueue = Object.fromEntries(Object.keys(CHAINS).map(c => [c, new Set()]));
const wantImage = (chain, token) => imageQueue[chain].add(token);
const imageTries = new Map();
setInterval(async () => {
 for (const chain of Object.keys(CHAINS)) {
  const batch = [...imageQueue[chain]].slice(0, 30);
  if (!batch.length) continue;
  try {
   const pairs = await (await fetch(`https://api.dexscreener.com/tokens/v1/${EVM_CHAINS[chain].dexscreener}/${batch.join(',')}`, {signal: AbortSignal.timeout(8000)})).json();
   for (const pair of Array.isArray(pairs) ? pairs : []) {
    const token = String(pair.baseToken?.address || '').toLowerCase(), item = live[chain].get(token);
    if (!item || !batch.includes(token)) continue;
    if (pair.info?.imageUrl && !item.logoUrl) item.logoUrl = pair.info.imageUrl;
    const links = Object.fromEntries((pair.info?.socials || []).map(x => [x.type, x.url]));
    item.social = {...item.social, ...Object.fromEntries(Object.entries({x: links.twitter, telegram: links.telegram, website: pair.info?.websites?.[0]?.url}).filter(([, v]) => v))};
    if (item.logoUrl) imageQueue[chain].delete(token);
   }
  } catch { /* retry */ }
  // Give up after ~2 minutes per token.
  for (const token of batch) { const n = (imageTries.get(chain + token) || 0) + 1; imageTries.set(chain + token, n); if (n > 40) imageQueue[chain].delete(token); }
  onChange(chain);
 }
}, 3000).unref?.();

// ---- Launchpad behind a Uniswap V4 hook / factory names (persisted) ----------------------------------------
const HOOK_FILE = join(process.cwd(), '.cache', 'v4-hook-launchpads.json');
let hookNames = {};
try { hookNames = JSON.parse(readFileSync(HOOK_FILE, 'utf8')) || {}; } catch { /* first run */ }
// Robinhood's Doppler hook = Bankr's launches (BasedBot: "Bankr · Uniswap V4"); Long.xyz / Anoncoin are told apart by their
// factory / metadata host before this label is used.
hookNames['4663:0x4e3468951d49f2eea976ed0d6e75ffcb44a9a544'] = 'Bankr';
hookNames['4663:0xd23c94bd8cbeb48c169c020e16a844aeab2368cc'] ||= 'Bottom.fun';
hookNames['4663:0x745d717620052a97a22deee2e5eba59583f3e0cc'] ||= 'Klik';
hookNames['8453:0x487f034772b128e917b23a4edfd53442aa8de0cc'] ||= 'Klik';
// Elysium launchpad hooks (each launchpad's docs, see LAUNCHPADS['99901']): set, not ||=, so a wrongly learned name is replaced.
for (const [hook, name] of [['0x6b1216a40b65c83e9c9e18a562c446697b8cf8ec', 'Montra'], ['0x8680965555dcea2a4c0ed3a29e59a8aa424e6acc', 'eleos'], ['0xe0def4221b9840a610d4e7d55812a79a6431a8ec', 'Ascend'],
 ['0x3ab88ddc3cf2a012af88b60828edb4553697e5dc', 'Volta'], ['0xc5a2ad712ebbca9f416bd9091731a7578c2a68cc', 'Evermor'], ['0xe11cafa5901b0aab51eb78251488400f9e4320cc', 'ElysPump'],
 ['0x92cc902b9ab7cc936ea30ea80d31f43994f4a0cc', 'Quoted'], ['0x0c835e6a51717a514144d95c7f0a1c640179e0cc', 'Kleos V4'], ['0x772accb053609d361593345e361d2a6854ede8cc', 'Kleos V4'],
 ['0x0fa71294c909b11a0b805df4763ba576c69c2acc', 'Kleos'], ['0x1fe9c91651d42a74048dcfcfa63175f8a12eeacc', 'Kleos'], ['0x6fe870c2baae410d8204a3a1b2093f615b6fa8c0', 'Elysium Machines']]) hookNames['99901:' + hook] = name;
const hookAsked = new Set();
function saveHooks() { try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(HOOK_FILE + '.tmp', JSON.stringify(hookNames)); renameSync(HOOK_FILE + '.tmp', HOOK_FILE); } catch { /* next learn retries */ } }
const GENERIC = /^(uniswap|pancakeswap|sushi|aerodrome|aero |slipstream|velodrome|ramses|metric|nami|manta|elfomo|alandale|giga|up\.? ?cl|abyss|robinhood rwa|curve|balancer)/i;
export function learnHook(chain, hook, name) {
 if (!hook || !name || GENERIC.test(name) || hookNames[chain + ':' + hook] === name) return;
 hookNames[chain + ':' + hook] = name; saveHooks();
 for (const item of live[chain]?.values() || []) if (item.hook === hook && (!item.protocolName || GENERIC.test(item.protocolName))) { item.protocolName = display(name, item); item.protocolId = 'hook:' + hook; }
 onChange(chain);
}
/** Feed rows that carry a real launchpad name teach the hook / factory of the same token. Only shared contracts
 *  (seen announcing several tokens) are learned: per-token contracts (curves) and infra (Permit2) never are. */
export function learnHooksFrom(chain, rows) {
 for (const row of rows) {
  const item = live[chain]?.get(String(row.tokenAddress || '').toLowerCase());
  if (!row.protocolName || GENERIC.test(row.protocolName) || row.source === 'onchain' || !item) continue;
  if (item.hook) learnHook(chain, item.hook, row.protocolName);
  if (item.factory && !INFRA.has(item.factory) && (factories[chain + ':' + item.factory]?.seen || 0) >= 3 && !(LAUNCHPADS[chain] || {})[item.factory]) learnFactory(chain, item.factory, row.protocolName);
  if (!item.protocolName) { item.protocolName = row.protocolName; item.protocolId = row.protocolId || 'feed'; }
 }
}
const geckoNet = {'8453': 'base', '1': 'eth', '4663': 'robinhood', '56': 'bsc'};
// Verified contract names (Sourcify, free) name hooks/factories: "DopplerHookInitializer" -> Doppler, etc.
// Doppler is shared infrastructure; launches sent by ERC-4337 smart wallets through it are Bankr's.
const BRANDS = [[/^ponsv2|pons ?v2/i, 'Pons V2'], [/longlaunch|longnova|longxyz|long\.xyz/i, 'Long.xyz'], [/advancedlaunch|basestonk/i, 'BaseStonk'],
 // Plain DEX factories (a pool made by hand, not a launchpad): named after the DEX so the plain-DEX rules apply.
 [/^liquidfactory|liquidlaunch/i, 'Liquid'], [/^klikfactory|klik.finance/i, 'Klik'], [/^endpointv2/i, null], // LayerZero endpoint: bridged tokens, not a launchpad
 [/^uniswapv2factory/i, 'Uniswap V2'], [/^uniswapv3factory/i, 'Uniswap V3'], [/^pancake(v2|v3)?factory/i, 'PancakeSwap'], [/^dvmfactory|dodo/i, 'DODO'], [/lunch/i, 'Lunch'], [/foboFactory|fobo/i, 'fobo.fun'], [/clanklaunch|clank\b/i, 'Clank.trade'],
 [/anoncoin/i, 'Anoncoin'], [/booming/i, 'Booming'], [/doppler/i, 'Doppler'], [/bankr/i, 'Bankr'], [/clanker/i, 'Clanker'], [/zora/i, 'Zora'], [/flaunch/i, 'Flaunch'], [/pons/i, 'Pons'],
 [/noxa/i, 'Noxa.Fun'], [/poolstrade|pools\.trade|poolsfun/i, 'Pools.trade'], [/torch/i, 'Torch'], [/frontier/i, 'Frontier'], [/programmable/i, 'Programmable'], [/pangea/i, 'Pangea'],
 [/fullfun|full\.fun/i, 'full.fun'], [/atomic/i, 'Atomic Green'], [/virtual/i, 'Virtuals'], [/flap/i, 'Flap'], [/strategy/i, 'Strategy'], [/apestore|ape\.store/i, 'Ape.store'], [/bonding|launchpad|memefactory|tokenfactory/i, null]];
const sourcifyCache = new Map();
async function sourcifyName(chain, address) {
 const r = await fetch(`https://sourcify.dev/server/v2/contract/${chain}/${address}?fields=compilation`, {signal: AbortSignal.timeout(8000)});
 const j = r.ok ? await r.json() : null;
 return j?.compilation ? `${j.compilation.name} ${j.compilation.fullyQualifiedName}` : null;
}
// Unknown verified contract: the project's own domain in its sources (e.g. "https://basestonk.io" in every file of
// AdvancedLauncherV7) names the launchpad. Library/tooling domains are ignored.
const LIB_DOMAINS = /github|openzeppelin|solady|uniswap|soliditylang|ethereum\.org|wikipedia|xn--|consensys|chain\.link|chainlink|transmissions11|vectorized|paradigm|t\.me|twitter|x\.com|discord|medium|docs\.|eips/i;
const DOMAIN_NAMES = {'basestonk.io': 'BaseStonk', 'openlaunch.lol': 'OpenLaunch', 'klik.finance': 'Klik', 'qubits.sh': 'Qubits'};
async function brandFromSources(chain, address) {
 const r = await fetch(`https://sourcify.dev/server/v2/contract/${chain}/${address}?fields=sources`, {signal: AbortSignal.timeout(10000)});
 const j = r.ok ? await r.json() : null;
 const count = new Map();
 for (const [path, file] of Object.entries(j?.sources || {})) {
  if (/node_modules|lib\/|@openzeppelin|forge-std|solmate|solady|v4-core|v4-periphery|permit2/i.test(path)) continue;
  for (const m of String(file.content || '').matchAll(/https?:\/\/(?:www\.)?([a-z0-9-]+\.[a-z.]{2,10})/gi)) {
   const d = m[1].toLowerCase();
   if (!LIB_DOMAINS.test(d)) count.set(d, (count.get(d) || 0) + 1);
  }
 }
 const best = [...count].sort((a, b) => b[1] - a[1])[0]?.[0];
 if (!best) return null;
 return DOMAIN_NAMES[best] || best.split('.')[0].replace(/^./, c => c.toUpperCase());
}
async function brandOf(chain, address) {
 const key = chain + ':' + address;
 if (!sourcifyCache.has(key)) sourcifyCache.set(key, (async () => {
  let name = await sourcifyName(chain, address).catch(() => null);
  // Upgradeable proxies (ERC-1967): the implementation carries the real contract name.
  if (!name || /proxy/i.test(name)) {
   const slot = await call(chain, 'eth_getStorageAt', [address, '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc', 'latest']).catch(() => null);
   const impl = slot && '0x' + slot.slice(26);
   if (impl && !/^0x0+$/.test(impl)) name = await sourcifyName(chain, impl).catch(() => name) || name;
  }
  return name;
 })());
 const name = await sourcifyCache.get(key);
 if (!name) return null;
 const known = BRANDS.find(([re]) => re.test(name));
 if (known) return known[1];
 const srcKey = 'src:' + key;
 if (!sourcifyCache.has(srcKey)) sourcifyCache.set(srcKey, brandFromSources(chain, address).catch(() => null));
 return sourcifyCache.get(srcKey);
}
function labelHook(chain, hook, item) {
 const known = hookNames[chain + ':' + hook];
 if (known) { item.protocolName = display(known, item); item.protocolId = 'hook:' + hook; return; }
 brandOf(chain, hook).then(brand => { if (brand) learnHook(chain, hook, brand); });
 if (hookAsked.has(chain + hook)) return;
 hookAsked.add(chain + hook);
 // One GeckoTerminal lookup per unknown hook, a minute after launch (Gecko indexes new tokens with a delay).
 setTimeout(async () => {
  try {
   const r = await fetch(`https://api.geckoterminal.com/api/v2/networks/${geckoNet[chain]}/tokens/${item.tokenAddress}/info`, {signal: AbortSignal.timeout(8000), headers: {accept: 'application/json'}});
   const lp = (await r.json()).data?.attributes?.launchpad_details;
   const name = lp?.name || lp?.launchpad_name;
   if (name) learnHook(chain, hook, String(name)); else hookAsked.delete(chain + hook);
  } catch { hookAsked.delete(chain + hook); }
 }, 60000);
}
export function learnFactory(chain, factory, name) {
 if (!factory || !name || GENERIC.test(name) || INFRA.has(factory) || hookNames[chain + ':f:' + factory] === name) return;
 hookNames[chain + ':f:' + factory] = name; saveHooks();
 for (const item of live[chain]?.values() || []) if (item.factory === factory && (!item.protocolName || GENERIC.test(item.protocolName))) { item.protocolName = display(name, item); item.protocolId = 'factory:' + factory; }
 onChange(chain);
}

// ---- Factory announcements (learned live, persisted) -------------------------------------------------------
const FACTORY_FILE = join(process.cwd(), '.cache', 'evm-factories.json');
let factories = {};
try { factories = JSON.parse(readFileSync(FACTORY_FILE, 'utf8')) || {}; } catch { /* first run */ }
// One-time clean-up (2026-11-13): Robinhood names learned from per-token Pons curve contracts (seen once), Permit2 and
// the Doppler hook taught as a factory made almost every Robinhood launch read "Pons V2".
for (const k of Object.keys(hookNames)) {
 const [chain, f, address] = k.split(':');
 if (f !== 'f') continue;
 if (INFRA.has(address) || (chain === '4663' && (factories[chain + ':' + address]?.seen || 0) <= 1 && !LAUNCHPADS['4663'][address]) || address === '0x4e3468951d49f2eea976ed0d6e75ffcb44a9a544') delete hookNames[k];
}
for (const k of Object.keys(factories)) { const [chain, address] = k.split(':'); if (INFRA.has(address) || (chain === '4663' && factories[k].seen <= 1)) delete factories[k]; }
saveHooks();
let factoryTimer = null;
function saveFactories() { clearTimeout(factoryTimer); factoryTimer = setTimeout(() => { try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(FACTORY_FILE + '.tmp', JSON.stringify(factories)); renameSync(FACTORY_FILE + '.tmp', FACTORY_FILE); } catch { /* retried */ } }, 1000); }
function rememberFactory(chain, factory, log, needle) {
 if (INFRA.has(factory)) return;
 const t = log.topics.findIndex((x, i) => i > 0 && x.includes(needle));
 const words = (log.data.length - 2) / 64, d = Array.from({length: words}, (_, i) => i).find(i => log.data.slice(2 + i * 64, 2 + (i + 1) * 64).includes(needle));
 const slot = t > 0 ? 't' + t : d !== undefined ? 'd' + d : null;
 if (!slot) return;
 const key = chain + ':' + factory, old = factories[key];
 factories[key] = {topic0: log.topics[0], slot, seen: (old?.seen || 0) + 1};
 if (!old || old.topic0 !== log.topics[0] || old.slot !== slot) saveFactories();
 else if (factories[key].seen === 3) saveFactories();
}
const tokenIn = (log, slot) => {
 const i = Number(slot.slice(1));
 const w = slot[0] === 't' ? log.topics[i] : '0x' + log.data.slice(2 + i * 64, 2 + (i + 1) * 64);
 return w ? ('0x' + w.slice(-40)).toLowerCase() : null;
};

// ---- Backfill on first view (like BasedBot: a selected network always has full columns) ---------------------
// Sources: learned factory announcements (shared contracts only), Pons V2 TokenLaunched, Doppler Airlock Create,
// V4 Initialize with a named hook. The newest KEEP_NEW tokens get metadata, launchpad, MC; activity since launch
// (curve buys/sells, V4/V2/V3 swaps) and holders (Transfer history) are read in batched address-filtered queries.
const backfillRuns = new Map();
// A range the RPC refuses (too many results / too wide) is split in halves down to 500 blocks before giving up.
async function logsRange(url, filter, from, to) {
 try { return await rpc(url, 'eth_getLogs', [{...filter, fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16)}]); }
 catch (e) {
  if (to - from < 500 || /rate limit/i.test(e.message)) throw e;
  const mid = Math.floor((from + to) / 2);
  return (await logsRange(url, filter, from, mid)).concat(await logsRange(url, filter, mid + 1, to));
 }
}
async function logsBack(chain, filter, fromBlock, head, {stopAt, url} = {}) {
 let out = [];
 const chunk = CHAINS[chain].chunk;
 for (let to = head; to >= fromBlock; to -= chunk) {
  const from = Math.max(fromBlock, to - chunk + 1);
  out = out.concat(await logsRange(url || urlFor(chain, filter), filter, from, to)); // (spread push overflows the stack on big ranges)
  if (stopAt && out.length >= stopAt) break;
 }
 return out;
}
async function backfillOnce(chain) {
 const metas = Object.entries(factories).filter(([k, v]) => k.startsWith(chain + ':') && v.seen >= 3).map(([k, v]) => ({factory: k.slice(chain.length + 1), ...v}));
 const last = backfillRuns.get(chain);
 if (last && (last.running || last.count === metas.length || Date.now() - last.time < 120000)) return;
 backfillRuns.set(chain, {running: true, count: metas.length, time: Date.now()});
 try {
  await measureBlockTime(chain);
  const latest = await call(chain, 'eth_getBlockByNumber', ['latest', false]), head = num(latest.number), headTime = num(latest.timestamp) * 1000;
  const span = Math.round((LAUNCH_SPAN[chain] || BACKFILL_SPAN) / blockMs[chain]), start = head - span, found = [];
  if (metas.length) {
   const topics = [...new Set(metas.map(m => m.topic0))], addresses = metas.map(m => m.factory);
   const logs = await logsBack(chain, {address: addresses, topics: [topics]}, start, head, {stopAt: KEEP_NEW * 3, url: chain === '4663' ? null : mintUrl(chain)}).catch(() => []);
   for (const log of logs) {
    const meta = metas.find(m => m.factory === log.address.toLowerCase() && m.topic0 === log.topics[0]);
    const token = meta && tokenIn(log, meta.slot);
    if (token && /^0x[0-9a-f]{40}$/.test(token)) found.push({token, factory: meta.factory, block: num(log.blockNumber), tx: log.transactionHash});
   }
  }
  if (PONS[chain]) {
   const logs = await logsBack(chain, {address: PONS[chain].factory, topics: [T.ponsLaunched]}, start, head, {stopAt: KEEP_NEW * 2}).catch(() => []);
   for (const log of logs) found.push({token: addressAt(log.topics[1]), factory: PONS[chain].factory, block: num(log.blockNumber), tx: log.transactionHash, ponsLog: log});
  }
  if (FLAP[chain]) {
   const logs = await logsBack(chain, {address: FLAP[chain], topics: [T.flapCreated]}, start, head, {stopAt: KEEP_NEW * 2}).catch(() => []);
   for (const log of logs) { try { const v = decodeAbiParameters(['uint256', 'address', 'uint256', 'address', 'string', 'string', 'string'].map(type => ({type})), log.data); found.push({token: v[3].toLowerCase(), factory: FLAP[chain], block: num(log.blockNumber), tx: log.transactionHash, flapMeta: v[6]}); } catch { /* skip */ } }
  }
  if (AIRLOCK[chain]) {
   const logs = await logsBack(chain, {address: AIRLOCK[chain], topics: [T.dopplerCreate]}, start, head, {stopAt: KEEP_NEW * 2}).catch(() => []);
   for (const log of logs) { const asset = log.topics.length > 1 ? addressAt(log.topics[1]) : ('0x' + word(log.data, 0).slice(26)).toLowerCase(); found.push({token: asset, factory: AIRLOCK[chain], block: num(log.blockNumber), tx: log.transactionHash, venue: 'Uniswap V4'}); }
  }
  // Uniswap V4 launches whose hook is a known launchpad (named before, or by its verified contract name).
  const inits = managersOf(chain).length ? await logsBack(chain, {address: managersOf(chain), topics: [T.initialize]}, start, head).catch(() => []) : [];
  const hooks = [...new Set(inits.map(l => ('0x' + word(l.data, 2).slice(26)).toLowerCase()).filter(h => h !== ZERO))];
  for (const hook of hooks.slice(0, 30)) if (!hookNames[chain + ':' + hook]) { const brand = await brandOf(chain, hook); if (brand) learnHook(chain, hook, brand); }
  const initsByToken = new Map();
  for (const l of inits) {
   const hook = ('0x' + word(l.data, 2).slice(26)).toLowerCase(), [c0, c1] = poolCurrencies(l, 'v4');
   for (const c of [c0, c1]) if (!isQuoteToken(chain, c)) initsByToken.set(c, l);
   const side = quoteSide(chain, c0, c1);
   if (!side) { noteUnquotedPool(chain, c0, c1); continue; }
   if (hookNames[chain + ':' + hook] && !found.some(f => f.token === side.token)) found.push({token: side.token, factory: hook, block: num(l.blockNumber), tx: l.transactionHash, venue: 'Uniswap V4', pool: l.topics[1], manager: l.address.toLowerCase()});
  }
  const newest = [...new Map(found.sort((a, b) => b.block - a.block).map(f => [f.token, f])).values()].filter(f => !live[chain].has(f.token)).slice(0, KEEP_NEW);
  const poolGrads = [];
  if (ACTIVE_BACKFILL[chain]) {
   // Plus the launches with the most swaps in the last 6 hours and those that graduated (price line crossed) in 48h.
   const byPool = new Map(found.filter(f => f.pool).map(f => [f.pool, f])), daySpan = Math.round(6 * 3600000 / blockMs[chain]); // 6h: ~20k swaps, ~25s
   // Swaps of known launch pools only (pool id topic filter, 100 ids per read): the chain's big pools stay out of it.
   const ids = [...byPool.keys()], count = new Map(), swaps = {length: 0};
   for (let i = 0; i < ids.length; i += 400) await Promise.all([0, 100, 200, 300].map(o => ids.slice(i + o, i + o + 100)).filter(g => g.length).map(async group => {
    const logs = await logsBack(chain, {address: managersFor(chain, found.filter(f => f.pool).map(f => ({manager: f.manager}))), topics: [T.swapV4, group]}, head - daySpan, head).catch(() => []);
    swaps.length += logs.length;
    for (const l of logs) count.set(l.topics[1], (count.get(l.topics[1]) || 0) + 1);
   }));
   for (const [address, topic] of GRAD_EVENTS[chain] || []) for (const l of await logsBack(chain, {address, topics: [topic]}, start, head).catch(() => [])) if (byPool.has(l.topics[1])) poolGrads.push(l);
   const want = new Set(newest.map(f => f.token));
   const extra = [...poolGrads.map(l => byPool.get(l.topics[1])), ...[...count].sort((a, b) => b[1] - a[1]).map(([pool]) => byPool.get(pool))]
    .filter(f => f && !want.has(f.token) && !live[chain].has(f.token) && want.add(f.token)).slice(0, ACTIVE_BACKFILL[chain]);
   newest.push(...extra);
   if (process.env.EVM_DEBUG) console.error('active backfill', extra.length, 'swaps', swaps.length, 'graduations', poolGrads.length);
  }
  if (process.env.EVM_DEBUG) console.error('backfill found', found.length, 'newest', newest.length, 'inits', inits.length);
  const pre = await prefetchTokens(chain, newest).catch(() => new Map());
  // Elysium's RPC takes wide bursts: 12 tokens at a time so the columns fill within seconds after a restart.
  const batch = chain === '99901' ? 12 : 4;
  for (let i = 0; i < newest.length; i += batch) await Promise.all(newest.slice(i, i + batch).map(f => backfillToken(chain, f, head, headTime, initsByToken.get(f.token), pre.get(f.token)).catch(e => { if (process.env.EVM_DEBUG) console.error('bt', e.message); })));
  const items = newest.map(f => live[chain].get(f.token)).filter(Boolean);
  await backfillHistory(chain, items, head, headTime);
  await flapState(chain, items.filter(i => i.flap)).catch(() => {});
  await priceBackfill(chain, items.filter(i => !(Number(i.market.marketCapUsd) > 0)).map(i => i.tokenAddress));
  for (const l of poolGrads) { const item = pools[chain].get(l.topics[1])?.item; if (item) markGraduated(chain, item.tokenAddress, Number(timeOf(chain, num(l.blockNumber), head, headTime)), item.venue || 'Uniswap V4'); }
  await backfillGraduated(chain, head, headTime).catch(() => {});
  await nameFactories(chain);
  onChange(chain);
 } catch (e) { if (process.env.EVM_DEBUG) console.error('backfill', chain, e); } finally { backfillRuns.set(chain, {running: false, count: metas.length, time: Date.now()}); }
}
/** decimals/symbol/name/totalSupply/tokenURI via Multicall3 + launch txs via one JSON-RPC batch, 25 tokens at a time. */
async function prefetchTokens(chain, list) {
 const out = new Map(), sels = ['0x313ce567', '0x95d89b41', '0x06fdde03', '0x18160ddd', '0x3c130d90', TOKEN_INFO];
 for (let i = 0; i < list.length; i += 25) {
  const part = list.slice(i, i + 25);
  const [reads, txs] = await Promise.all([multiRead(chain, part.flatMap(f => sels.map(sel => [f.token, sel]))),
   rpcBatch(rpcUrl(chain), part.map(f => ['eth_getTransactionByHash', [f.tx]])).catch(() => part.map(() => null))]);
  part.forEach((f, j) => { const r = reads.slice(j * 6, j * 6 + 6); out.set(f.token, {dec: r[0], sym: r[1], name: r[2], supply: r[3], uri: r[4], info: r[5], tx: txs[j]}); });
 }
 return out;
}
// Flap curve state for backfilled / restored tokens: getTokenV8Safe(token) -> status, price (quote x 1e18, word 3),
// quote token (word 9), pool (word 14), progress x 1e18 (word 15). Read with Multicall3.
const FLAP_STATE = t('getTokenV8Safe(address)').slice(0, 10);
async function flapState(chain, items) {
 if (!FLAP[chain] || !items.length) return;
 const reads = await multiRead(chain, items.map(i => [FLAP[chain], FLAP_STATE + i.tokenAddress.slice(2).padStart(64, '0')]));
 items.forEach((item, i) => {
  const h = reads[i];
  if (!h || h.length < 2 + 64 * 16) return;
  const w = k => BigInt('0x' + h.slice(2 + k * 64, 2 + (k + 1) * 64));
  const quote = ('0x' + h.slice(2 + 9 * 64 + 24, 2 + 10 * 64)).toLowerCase(), progress = Number(w(15)) / 1e16, price = Number(w(3)) / 1e18;
  item.flap = true; item.flapQuote = quote === ZERO ? undefined : quote;
  if (progress > 0) item.bondingPercent = String(Math.min(100, progress));
  const q = quoteUsd(chain, item.flapQuote || ZERO);
  if (q && price > 0 && item.supply > 0) { item.market.marketCapUsd = String(price * q * item.supply); item.priceUsd = String(price * q); }
 });
 onChange(chain);
}
async function backfillToken(chain, f, head, headTime, init, pre) {
 let [dec, sym, name, supply, tx, uriHex] = pre && pre.dec !== '0x' ? [pre.dec, pre.sym, pre.name, pre.supply, pre.tx, pre.uri] : await Promise.all([erc20(chain, f.token, '0x313ce567'), erc20(chain, f.token, '0x95d89b41').catch(() => '0x'), erc20(chain, f.token, '0x06fdde03').catch(() => '0x'),
  erc20(chain, f.token, '0x18160ddd'), call(chain, 'eth_getTransactionByHash', [f.tx]).catch(() => null), erc20(chain, f.token, '0x3c130d90').catch(() => '0x')]);
 if (!dec || dec === '0x' || !supply || supply === '0x') return;
 if (!tx) tx = await call(chain, 'eth_getTransactionByHash', [f.tx]).catch(() => null); // batch entry refused
 const decimals = num(dec), symbol = text(sym);
 if (!Number.isInteger(decimals) || decimals > 36 || !symbol || live[chain].has(f.token)) return;
 const viaEntryPoint = tx && ENTRY_POINTS.has(String(tx.to).toLowerCase()) ? String(tx.to).toLowerCase() : false;
 const uri = text(uriHex);
 // Bankr launches go through the ERC-4337 EntryPoint v0.6 with Bankr's paymaster; v0.7 launches are named by URI.
 const lp = classify(chain, {tx, receipt: null, token: f.token, uri}) || (String(tx?.to).toLowerCase() === EP06 && (f.factory === AIRLOCK[chain] || /doppler/i.test(hookNames[chain + ':' + f.factory] || '')) ? {name: 'Bankr', factory: f.factory} : null);
 const learned = hookNames[chain + ':f:' + f.factory] || hookNames[chain + ':' + f.factory];
 const named = lp?.name || (f.ponsLog ? PONS[chain].name : learned ? display(learned, {viaEntryPoint}) : f.factory === AIRLOCK[chain] ? (chain === '4663' ? 'Bankr' : 'Doppler') : '');
 const item = newItem(chain, f.token, {viaEntryPoint, venue: f.venue || 'Bonding curve', name: text(name) || symbol, symbol, decimals, supply: Number(BigInt(supply)) / 10 ** decimals,
  createdTimestamp: timeOf(chain, f.block, head, headTime), createdBlock: f.block, quoteTokenAddress: EVM_CHAINS[chain].wrapped,
  protocolId: named ? 'factory:' + (lp?.factory || f.factory) : '', protocolName: named, creatorAddress: tx && !viaEntryPoint ? tx.from.toLowerCase() : undefined, factory: lp?.factory || f.factory});
 attachBook(item, chain, {supply: item.supply, creator: item.creatorAddress, block: f.block, exclude: [ZERO, f.token, f.factory, ...managersOf(chain)]});
 live[chain].set(f.token, item);
 if (f.ponsLog) attachCurve(chain, item, f.ponsLog);
 if (f.factory === FLAP[chain]) { item.flap = true; item.protocolName = 'Flap'; item.protocolId = 'factory:' + f.factory; if (f.flapMeta) { const m = String(f.flapMeta).trim(); f.uriOverride = /^(ipfs|https?):/.test(m) ? m : 'ipfs://' + m; } }
 if (init) {
  const side = sideFor(f.token, ...poolCurrencies(init, 'v4'));
  const hook = ('0x' + word(init.data, 2).slice(26)).toLowerCase();
  if (hook !== ZERO) { item.hook = hook; item.book.exclude.add(hook); if (!item.protocolName) labelHook(chain, hook, item); }
  if (side) await trackPool(chain, item, init, 'v4', side, num(init.blockNumber)).catch(() => {});
 }
 if (item.curve) refreshCurve(chain, item);
 if (uri || f.uriOverride) loadMetaFromUri(chain, item, uri || f.uriOverride);
 else if (!applyInfo(chain, item, tokenInfo(pre?.info))) {
  // Metadata only inside the launch event (fobo.fun, Long.xyz, Lunch...): read the launch receipt once.
  const receipt = await call(chain, 'eth_getTransactionReceipt', [f.tx]).catch(() => null);
  if (receipt) loadMeta(chain, item, receipt, ''); else wantImage(chain, f.token);
 }
 if (!item.protocolName || /^(Zora|Clanker)$/.test(item.protocolName)) identify(chain, item);
}
async function loadMetaFromUri(chain, item, uri) {
 item.metadataUri = uri;
 const meta = await fetchTokenMeta(uri).catch(() => null);
 if (meta?.image) item.logoUrl = meta.image;
 if (meta) item.social = {...item.social, ...Object.fromEntries(Object.entries({x: meta.x, telegram: meta.telegram, website: meta.website}).filter(([, v]) => v))};
 if (!item.logoUrl) wantImage(chain, item.tokenAddress);
 onChange(chain);
}
/** Trades (curve buys/sells, V4/V2/V3 swaps) and holders since launch for backfilled tokens: one address-filtered
 *  query per block chunk for all of them. A chunk that fails leaves holders unknown ("—") rather than partial. */
async function backfillHistory(chain, items, head, headTime) {
 if (!items.length) return;
 const from = Math.min(...items.map(i => i.createdBlock || head));
 const curveAddrs = items.filter(i => i.curve).map(i => i.curve.address);
 const v4 = items.map(i => i.poolRef?.kind === 'v4' ? i.poolRef.id : null).filter(Boolean);
 const activity = [];
 try {
  if (curveAddrs.length) for (let i = 0; i < curveAddrs.length; i += 200) for (const l of await logsBack(chain, {address: curveAddrs.slice(i, i + 200), topics: [[T.curveBuy, T.curveSell]]}, from, head)) activity.push(l);
  if (v4.length) for (let i = 0; i < v4.length; i += 100) for (const l of await logsBack(chain, {address: managersFor(chain, items.map(i => i.poolRef)), topics: [T.swapV4, v4.slice(i, i + 100)]}, from, head)) activity.push(l);
 } catch (e) { if (process.env.EVM_DEBUG) console.error('history', e.message); }
 if (process.env.EVM_DEBUG) console.error('history logs', activity.length, 'curves', curveAddrs.length, 'v4', v4.length);
 for (const log of activity.sort((a, b) => num(a.blockNumber) - num(b.blockNumber) || num(a.logIndex) - num(b.logIndex))) { try { onActivity(chain, log, head, headTime); } catch { /* skip */ } }
 await holderHistory(chain, items, head);
}
async function holderHistory(chain, items, head) {
 if (!head) head = num((await call(chain, 'eth_getBlockByNumber', ['latest', false])).number);
 for (let i = 0; i < items.length; i += 100) {
  const group = Object.assign(items.slice(i, i + 100), {retried: items.retried}), start = Math.min(...group.map(t => t.createdBlock || head));
  const transfers = await logsBack(chain, {address: group.map(t => t.tokenAddress), topics: [TRANSFER]}, start, head).catch(e => { if (process.env.EVM_DEBUG) console.error('transfers', e.message); return null; });
  if (!transfers) {
   for (const t of group) t.tags = {};
   // Usually the RPC's per-minute limit during the backfill burst: one more try once it has reset.
   if (!group.retried) { const again = group.filter(t => t.book); again.retried = true; setTimeout(() => holderHistory(chain, again).catch(() => {}), 65000); }
   continue;
  }
  for (const t of group) t.book?.balances.clear();
  for (const l of transfers.sort((a, b) => num(a.blockNumber) - num(b.blockNumber) || num(a.logIndex) - num(b.logIndex))) applyTransfer(live[chain].get(l.address.toLowerCase()), l);
  onChange(chain);
 }
}
async function priceBackfill(chain, tokens) {
 if (!tokens.length) return;
 const done = tokens.filter(a => live[chain].get(a)?.bondingPercent === '100'), open = tokens.filter(a => !done.includes(a));
 const prices = new Map([...await tokenPricesUsd(chain, open).catch(() => new Map()), ...await tokenPricesUsd(chain, done, {dexOnly: true}).catch(() => new Map())]);
 for (const token of tokens) {
  const item = live[chain].get(token), p = prices.get(token);
  if (item && p?.price && item.supply) { item.market.marketCapUsd = String(p.price * item.supply); item.priceUsd = String(p.price); }
  if (item && p?.logo && !item.logoUrl) item.logoUrl = p.logo;
 }
}
/** Name the busiest unnamed factories once: Sourcify, else GeckoTerminal launchpad_details. */
const factoryAsked = new Set();
async function nameFactories(chain) {
 const counts = new Map();
 for (const item of live[chain].values()) if (item.factory && !INFRA.has(item.factory) && !hookNames[chain + ':f:' + item.factory]) counts.set(item.factory, [...(counts.get(item.factory) || []), item.tokenAddress]);
 const todo = [...counts].filter(([f, list]) => !factoryAsked.has(chain + f) && list.length >= 2).sort((a, b) => b[1].length - a[1].length).slice(0, 8);
 for (const [factory, tokens] of todo) {
  factoryAsked.add(chain + factory);
  const brand = await brandOf(chain, factory);
  if (brand) { learnFactory(chain, factory, brand); continue; }
  for (const token of tokens.slice(0, 2)) {
   try {
    const info = await (await fetch(`https://api.geckoterminal.com/api/v2/networks/${geckoNet[chain]}/tokens/${token}/info`, {signal: AbortSignal.timeout(8000), headers: {accept: 'application/json'}})).json();
    const lp = info.data?.attributes?.launchpad_details;
    const name = lp?.name || lp?.launchpad_name;
    if (name) { learnFactory(chain, factory, String(name)); break; }
   } catch { /* next token */ }
   await sleep(2500);
  }
 }
}

// ---- Graduating / Graduated on EVM (like BasedBot) ---------------------------------------------------------
// Graduated: only real migrations: Pons V2 PoolGraduated (live + 3-day backfill), or on other chains a curve token
// whose first DEX pool appears >60s after its launch block / a pool created in a tx of a named curve launchpad.
// Graduating ("Final Stretch"): tokens still on a curve, highest real bonding % first (Pons V2 reads the curve
// reserves); chains without curve state list curve tokens with a market cap, without an invented %.
// No age cutoff: the last KEEP_LIST of each list stay (persisted), newer ones push older ones out.
const graduatedEvm = Object.fromEntries(Object.keys(CHAINS).map(c => [c, new Map()]));
function markGraduated(chain, token, time, venue) {
 const item = live[chain].get(token);
 if (!item || graduatedEvm[chain].has(token)) return;
 graduatedEvm[chain].set(token, {time, venue});
 item.bondingPercent = '100';
 onChange(chain);
}
export function evmGraduated(chain) {
 return [...(graduatedEvm[chain] || new Map())].map(([token, g]) => {
  const item = live[chain].get(token);
  return item && item.protocolName && {...item, venue: g.venue || item.venue, bondingPercent: '100', migratedEndTimestamp: g.time ? String(g.time) : undefined, launchUnknown: g.time ? item.launchUnknown : true};
 }).filter(Boolean).sort((a, b) => Number(b.migratedEndTimestamp) - Number(a.migratedEndTimestamp)).slice(0, KEEP_LIST);
}
// Final Stretch = curves past this share (like other terminals; a 0.3% curve is not "graduating").
const FINAL_STRETCH = 20;
export function evmGraduating(chain) {
 // Launch-pool tokens (single-sided Uniswap v4 launches: o1, Clanker, Bankr, Long.xyz, Zora...) join with their real
 // launch-pool progress (share of the seeded token inventory already bought out of the pool).
 const pooled = [...(live[chain]?.values() || [])].filter(t => t.launchPool && !graduatedEvm[chain]?.has(t.tokenAddress) && (t.priceLine ? Number(t.bondingPercent) >= PRICE_LINE_STRETCH && Number(t.bondingPercent) < 100
  : t.priceProgress ? Number(t.bondingPercent) >= PRICE_STRETCH && Number(t.bondingPercent) < PRICE_DONE
  : Number(t.bondingPercent) >= LAUNCH_POOL_STRETCH && Number(t.bondingPercent) < LAUNCH_POOL_DONE));
 const open = [...(live[chain]?.values() || [])].filter(t => t.protocolName && !graduatedEvm[chain]?.has(t.tokenAddress) && !DIRECT.test(t.protocolName));
 const withCurve = open.filter(t => (t.curve || t.flap || t.livo) && Number(t.bondingPercent) >= FINAL_STRETCH && Number(t.bondingPercent) < 100).sort((a, b) => Number(b.bondingPercent) - Number(a.bondingPercent));
 const rest = open.filter(t => !t.curve && !t.flap && t.venue === 'Bonding curve' && Number(t.market?.marketCapUsd) > 0).sort((a, b) => Number(b.market.marketCapUsd) - Number(a.market.marketCapUsd));
 return [...withCurve, ...pooled, ...rest].sort((a, b) => (Number(b.bondingPercent) || 0) - (Number(a.bondingPercent) || 0)).slice(0, KEEP_LIST);
}
// ---- Launch pools (no curve: the token is sold out of a single-sided Uniswap v4 position) --------------------
// Inventory = the token's balance held by the PoolManager (only its own pools hold it). Seed = that balance the first
// time the token is seen (fresh launches are tracked within seconds). Progress = (seed - now) / seed; the launch pool
// counts as completed (Graduated) once >= LAUNCH_POOL_DONE % of the seeded inventory has been bought.
// Launch pools (no curve, one token-side range) never migrate on-chain. Like BasedBot's Base / Ethereum columns, a
// launch pool with >= 3% of its seeded inventory bought is in Final Stretch and with >= 15% bought (BasedBot lists o1 pools at ~18% sold as Migrated) it counts as graduated.
const LAUNCH_POOL_DONE = 15;
// A launch pool sells its inventory more slowly than a curve fills (o1 cards show single-digit bars for active tokens):
// 10% of the seeded inventory bought is its final stretch.
const LAUNCH_POOL_STRETCH = 3;
const BALANCE_OF = '0x70a08231';
setInterval(async () => {
 for (const chain of Object.keys(CHAINS)) {
  if (Date.now() - (demand[chain] || 0) > IDLE_STOP || !CHAINS[chain].poolManager) continue;
  const items = [...live[chain].values()].filter(t => DIRECT.test(t.protocolName || '') && !t.priceProgress && t.poolRef?.kind === 'v4' && !graduatedEvm[chain]?.has(t.tokenAddress)).slice(-400);
  if (!items.length) continue;
  const pmOf = t => (t.poolRef?.manager || CHAINS[chain].poolManager).slice(2).padStart(64, '0');
  try {
   // Seed = the pool's inventory one block after launch (historical read, once per token, 20 per round).
   // Elysium (hundreds of launches a day): 100 per round in one JSON-RPC batch to its archive endpoint.
   const seedBatch = CHAINS[chain].archive ? 100 : 20, todo = items.filter(t => !t.poolSeedAtLaunch && t.createdBlock).slice(0, seedBatch);
   const seeds = CHAINS[chain].archive
    ? await rpcBatch(CHAINS[chain].archive || CHAINS[chain].openLogs, todo.map(t => ['eth_call', [{to: t.tokenAddress, data: BALANCE_OF + pmOf(t)}, '0x' + (Number(t.createdBlock) + 1).toString(16)]])).catch(() => null)
    : null;
   for (const [k, t] of todo.entries()) {
    const h = seeds ? seeds[k] : await call(chain, 'eth_call', [{to: t.tokenAddress, data: BALANCE_OF + pmOf(t)}, '0x' + (Number(t.createdBlock) + 1).toString(16)]).catch(() => null);
    if (seeds && h == null) continue; // refused batch entry: retried next round
    Object.defineProperty(t, 'poolSeedAtLaunch', {value: true, writable: true, configurable: true, enumerable: false});
    if (h && h !== '0x' && BigInt(h) > 0n) Object.defineProperty(t, 'poolSeed', {value: String(BigInt(h)), writable: true, configurable: true, enumerable: false});
   }
   const res = await multiRead(chain, items.map(t => [t.tokenAddress, BALANCE_OF + pmOf(t)]));
   let changed = false;
   items.forEach((t, i) => {
    if (!res[i] || res[i] === '0x') return;
    const held = BigInt(res[i]);
    if (t.poolSeed === undefined || held > BigInt(t.poolSeed)) { Object.defineProperty(t, 'poolSeed', {value: String(held), writable: true, configurable: true, enumerable: false}); }
    const seed = BigInt(t.poolSeed);
    if (seed === 0n) return;
    const progress = Math.max(0, Math.min(100, Number((seed - held) * 10000n / seed) / 100));
    if (String(progress) !== t.bondingPercent) { t.bondingPercent = String(progress); t.launchPool = true; changed = true; }
    if (progress < LAUNCH_POOL_DONE) Object.defineProperty(t, 'lpSeenOpen', {value: true, writable: true, configurable: true, enumerable: false});
    // Crossed while watched: graduation time = now. Already past it when first read: graduated, time unknown (0).
    if (progress >= LAUNCH_POOL_DONE) markGraduated(chain, t.tokenAddress, t.lpSeenOpen ? Date.now() : 0, t.venue || 'Uniswap V4');
   });
   if (changed) onChange(chain);
  } catch { /* next round */ }
 }
}, 30000).unref?.();
// Curve tokens without on-chain curve state get a market cap from DexScreener / GeckoTerminal every minute.
setInterval(async () => {
 for (const chain of Object.keys(CHAINS)) {
  if (Date.now() - (demand[chain] || 0) > IDLE_STOP) continue;
  // Plus graduated tokens whose tracked pool went quiet (> 5 min without a trade): the pool the stream picked may not be
  // where the token trades (seen: a Flap BSC token tracked on Flap's own pair contract while it traded on PancakeSwap,
  // price frozen at graduation). Their price comes from the live DEX pool (dexOnly).
  const quiet = t => t.pooled && t.bondingPercent === '100' && t.supply && Date.now() - (t.trades?.length ? t.trades[t.trades.length - 1].time : 0) > 5 * 60_000;
  const all = [...live[chain].values()];
  const curve = [...all.filter(t => quiet(t)).slice(-60), ...all.filter(t => !t.curve && !t.pooled && t.protocolName && t.supply).slice(-60)];
  if (!curve.length) continue;
  // Graduated tokens: their DEX pool price only (DexScreener's curve pair is frozen at the graduation price).
  const done = curve.filter(t => t.bondingPercent === '100'), open = curve.filter(t => t.bondingPercent !== '100');
  const prices = new Map([...await tokenPricesUsd(chain, open.map(t => t.tokenAddress)).catch(() => new Map()), ...await tokenPricesUsd(chain, done.map(t => t.tokenAddress), {dexOnly: true}).catch(() => new Map())]);
  for (const t of curve) { const p = prices.get(t.tokenAddress); if (p?.price) { t.market.marketCapUsd = String(p.price * t.supply); t.priceUsd = String(p.price); } if (p?.logo && !t.logoUrl) t.logoUrl = p.logo; }
  onChange(chain);
 }
}, 60000).unref?.();

const POOL_TOPICS = () => [T.pairCreated, T.poolCreated, T.initialize];
async function backfillGraduated(chain, head, headTime) {
 if (LIVO[chain]) {
  const span = Math.round(GRADUATED_SPAN / blockMs[chain]);
  const logs = await logsBack(chain, {address: LIVO[chain], topics: [T.livoGraduated]}, head - span, head, {stopAt: KEEP_LIST}).catch(() => []);
  for (const l of logs) {
   const token = addressAt(l.topics[1]);
   if (graduatedEvm[chain].has(token)) continue;
   const fresh = !live[chain].has(token);
   if (fresh) await backfillToken(chain, {token, factory: LIVO[chain], block: num(l.blockNumber), tx: l.transactionHash, venue: 'Uniswap'}, head, headTime).catch(() => {});
   const item = live[chain].get(token);
   if (item) { if (fresh) item.launchUnknown = true; item.livo = true; item.protocolName = 'Livo'; item.protocolId = 'factory:' + LIVO[chain]; markGraduated(chain, token, Number(timeOf(chain, num(l.blockNumber), head, headTime)), 'Uniswap'); }
  }
 }
 if (FLAP[chain]) {
  const span = Math.round(GRADUATED_SPAN / blockMs[chain]);
  const logs = await logsBack(chain, {address: FLAP[chain], topics: [T.flapDex]}, head - span, head, {stopAt: KEEP_LIST}).catch(() => []);
  for (const l of logs) {
   const [token] = decodeAbiParameters([{type: 'address'}, {type: 'address'}, {type: 'uint256'}, {type: 'uint256'}], l.data), a = token.toLowerCase();
   if (graduatedEvm[chain].has(a)) continue;
   const fresh = !live[chain].has(a);
   if (fresh) await backfillToken(chain, {token: a, factory: FLAP[chain], block: num(l.blockNumber), tx: l.transactionHash, venue: 'PancakeSwap'}, head, headTime).catch(() => {});
   const item = live[chain].get(a);
   // Built from the migration tx: its launch time is unknown (createdTimestamp = migration block), not a direct listing.
   if (item && fresh) item.launchUnknown = true;
   if (item) { item.flap = true; item.protocolName = 'Flap'; item.venue = 'PancakeSwap'; markGraduated(chain, a, Number(timeOf(chain, num(l.blockNumber), head, headTime)), 'PancakeSwap'); }
  }
 }
 if (PONS[chain]) {
  const span = Math.round(GRADUATED_SPAN / blockMs[chain]);
  const logs = await logsBack(chain, {address: PONS[chain].factory, topics: [T.ponsGraduated]}, head - span, head, {stopAt: KEEP_LIST});
  const todo = logs.map(l => ({token: addressAt(l.topics[1]), block: num(l.blockNumber), tx: l.transactionHash})).filter(g => !graduatedEvm[chain].has(g.token));
  for (let i = 0; i < todo.length; i += 8) await Promise.all(todo.slice(i, i + 8).map(async g => {
   if (!live[chain].has(g.token)) {
    const launched = await logsBack(chain, {address: PONS[chain].factory, topics: [T.ponsLaunched, '0x' + g.token.slice(2).padStart(64, '0')]}, Math.max(0, g.block - span), g.block, {stopAt: 1}).catch(() => []);
    const l = launched[0];
    await backfillToken(chain, {token: g.token, factory: PONS[chain].factory, block: l ? num(l.blockNumber) : g.block, tx: l?.transactionHash || g.tx, ponsLog: l}, head, headTime).catch(() => {});
   }
   const item = live[chain].get(g.token);
   if (item) {
    curves[chain].delete(item.curve?.address); item.venue = 'Uniswap V4';
    // Its DEX pool isn't tracked: trade counts/volume are unknown ("—"), not zero.
    if (!item.poolRef && !(Number(item.market.txCount1h) > 0)) item.market = {marketCapUsd: item.market.marketCapUsd};
    markGraduated(chain, g.token, Number(timeOf(chain, g.block, head, headTime)), 'Uniswap V4');
   }
  }));
  await priceBackfill(chain, [...graduatedEvm[chain].keys()]);
  return;
 }
 const c = CHAINS[chain], span = Math.round(BACKFILL_SPAN / blockMs[chain]), logs = [];
 for (let to = head; to > head - span && logs.length < 3000; to -= c.chunk) {
  const from = Math.max(head - span, to - c.chunk + 1);
  logs.push(...await logsFor(chain, {...(c.factories ? {address: Object.keys(c.factories)} : {}), fromBlock: '0x' + from.toString(16), toBlock: '0x' + to.toString(16), topics: [POOL_TOPICS()]}).catch(() => []));
 }
 const named = new Map(Object.entries(hookNames).filter(([k, v]) => k.startsWith(chain + ':') && !DIRECT.test(v)).map(([k, v]) => [k.slice(chain.length + 1).replace(/^f:/, ''), v]));
 const createTopics = new Map(Object.entries(factories).filter(([k]) => k.startsWith(chain + ':')).map(([k, v]) => [k.slice(chain.length + 1), v.topic0]));
 const recent = logs.sort((a, b) => num(b.blockNumber) - num(a.blockNumber)).slice(0, 300);
 let added = 0;
 for (let i = 0; i < recent.length && added < KEEP_LIST; i += 8) {
  await Promise.all(recent.slice(i, i + 8).map(async log => {
   const kind = log.topics[0] === T.initialize ? 'v4' : log.topics[0] === T.poolCreated ? 'v3' : 'v2';
   const side = quoteSide(chain, addressAt(log.topics[kind === 'v4' ? 2 : 1]), addressAt(log.topics[kind === 'v4' ? 3 : 2]));
   if (!side || graduatedEvm[chain].has(side.token)) return;
   const receipt = await call(chain, 'eth_getTransactionReceipt', [log.transactionHash]).catch(() => null);
   if (!receipt) return;
   const launchpad = receipt.logs.map(l => l.address.toLowerCase()).find(a => named.has(a) && !managersOf(chain).includes(a));
   if (!launchpad) return;
   const createTopic = createTopics.get(launchpad);
   if (createTopic && receipt.logs.some(l => l.address.toLowerCase() === launchpad && l.topics[0] === createTopic)) return; // a launch, not a migration
   const block = num(log.blockNumber), time = Number(timeOf(chain, block, head, headTime));
   const venue = c.factories?.[log.address.toLowerCase()] || (kind === 'v4' ? 'Uniswap V4' : kind === 'v3' ? 'Uniswap V3' : 'Uniswap V2');
   if (!live[chain].has(side.token)) await backfillToken(chain, {token: side.token, factory: launchpad, block, tx: log.transactionHash, venue}, head, headTime).catch(() => {});
   const item = live[chain].get(side.token);
   if (!item || DIRECT.test(item.protocolName || named.get(launchpad))) return;
   if (!item.protocolName) item.protocolName = named.get(launchpad);
   markGraduated(chain, side.token, time, venue);
   added++;
  }));
 }
 await priceBackfill(chain, [...graduatedEvm[chain].keys()]);
}

// ---- Retention + persistence -----------------------------------------------------------------------------
// Kept: newest KEEP_NEW launches + the Graduating and Graduated lists. Everything else is dropped from memory (and
// from trade/transfer tracking). The kept rows are written to disk and restored (still tracked live) after a restart.
const LIST_FILE = join(process.cwd(), '.cache', 'evm-trenches.json');
function keptTokens(chain) {
 const pinned = [...(viewed[chain]?.entries() || [])].filter(([, at]) => Date.now() - at < 300000).map(([t]) => t);
 const recent = [...live[chain].values()].filter(t => t.symbol && Date.now() - created(t) <= BACKFILL_SPAN).sort((a, b) => created(b) - created(a)).slice(0, KEEP_TRACKED);
 return new Set([...evmItems(chain), ...recent, ...evmGraduating(chain), ...evmGraduated(chain)].map(t => t.tokenAddress).concat(pinned));
}
function prune(chain) {
 if (live[chain].size <= KEEP_TRACKED + 2 * KEEP_LIST) return;
 const keep = keptTokens(chain);
 for (const [token, item] of live[chain]) {
  if (keep.has(token) || pending[chain].has(token)) continue;
  live[chain].delete(token);
  if (item.curve) curves[chain].delete(item.curve.address);
  if (item.poolRef) pools[chain].delete(item.poolRef.id);
 }
 for (const token of graduatedEvm[chain].keys()) if (!live[chain].has(token)) graduatedEvm[chain].delete(token);
}
let saveDirty = false;
const markDirty = () => { saveDirty = true; };
setInterval(() => {
 for (const chain of Object.keys(CHAINS)) prune(chain);
 if (!saveDirty) return;
 saveDirty = false;
 const out = {};
 for (const chain of Object.keys(CHAINS)) {
  const keep = keptTokens(chain);
  out[chain] = {items: [...live[chain].values()].filter(t => keep.has(t.tokenAddress)).map(t => ({...t, trades: (t.trades || []).slice(-120)})), graduated: [...graduatedEvm[chain]]};
 }
 try { mkdirSync(join(process.cwd(), '.cache'), {recursive: true}); writeFileSync(LIST_FILE + '.tmp', JSON.stringify(out)); renameSync(LIST_FILE + '.tmp', LIST_FILE); } catch { saveDirty = true; }
}, 30000).unref?.();
try {
 const saved = JSON.parse(readFileSync(LIST_FILE, 'utf8'));
 for (const [chain, entry] of Object.entries(saved || {})) {
  if (!live[chain]) continue;
  for (const raw of entry.items || []) {
   const {trades, ...item} = raw;
   if (!item.tokenAddress || live[chain].has(item.tokenAddress)) continue;
   Object.defineProperty(item, 'trades', {value: Array.isArray(trades) ? trades : [], enumerable: false, writable: true});
   item.restored = true;
   // Re-label from the current factory map (a factory may have been mislabelled when the row was saved).
   const fixed = item.factory && LAUNCHPADS[chain]?.[item.factory];
   if (fixed && item.protocolId === 'factory:' + item.factory && item.protocolName !== fixed) { item.protocolName = fixed; item.protocolLogo = null; }
   live[chain].set(item.tokenAddress, item);
   if (item.curve && !(entry.graduated || []).some(([t]) => t === item.tokenAddress)) curves[chain].set(item.curve.address, item);
   const p = item.poolRef;
   if (p) pools[chain].set(p.id, {id: p.id, kind: p.kind, chain, token: item.tokenAddress, quote: p.quote, tokenIs0: p.tokenIs0, decimals: item.decimals, quoteDecimals: p.quoteDecimals, supply: item.supply, item,
    ...(p.openPrice ? {openPrice: p.openPrice, ...(PRICE_LINE[item.protocolName] ? {lineMultiple: PRICE_LINE[item.protocolName]} : {})} : {})});
  }
  for (const [token, g] of entry.graduated || []) if (live[chain].has(token)) graduatedEvm[chain].set(token, g);
 }
} catch { /* first run */ }
// Restored rows: holder books are rebuilt from Transfer history once the chain is viewed.
const rebuilt = new Set();
async function rebuildRestored(chain) {
 if (rebuilt.has(chain)) return;
 rebuilt.add(chain);
 const items = [...live[chain].values()].filter(t => t.restored && !t.book && t.decimals !== undefined && t.createdBlock);
 if (!items.length) return;
 const latest = await call(chain, 'eth_getBlockByNumber', ['latest', false]).catch(() => null);
 if (!latest) { rebuilt.delete(chain); return; }
 const head = num(latest.number), span = Math.round(BACKFILL_SPAN / blockMs[chain]);
 const recent = items.filter(t => head - t.createdBlock <= span);
 for (const t of recent) attachBook(t, chain, {supply: t.supply, creator: t.creatorAddress, block: t.createdBlock, exclude: [ZERO, t.tokenAddress, t.factory, ...managersOf(chain), t.hook, t.curve?.address, t.poolRef?.kind === 'v2' || t.poolRef?.kind === 'v3' ? t.poolRef.id : null]});
 for (let i = 0; i < recent.length; i += 100) {
  const group = recent.slice(i, i + 100);
  const transfers = await logsBack(chain, {address: group.map(t => t.tokenAddress), topics: [TRANSFER]}, Math.min(...group.map(t => t.createdBlock)), head).catch(() => null);
  if (!transfers) continue;
  const fresh = new Map(group.map(t => [t.tokenAddress, t]));
  for (const t of group) t.book.balances.clear();
  for (const l of transfers.sort((a, b) => num(a.blockNumber) - num(b.blockNumber) || num(a.logIndex) - num(b.logIndex))) applyTransfer(fresh.get(l.address.toLowerCase()), l);
 }
 for (const t of items.filter(t => t.curve)) refreshCurve(chain, t);
 // Rows saved without an image: retry the token's own metadata once.
 const bare = items.filter(t => !t.logoUrl).slice(0, 150);
 if (bare.length) {
  const reads = await multiRead(chain, bare.flatMap(t => [[t.tokenAddress, '0x3c130d90'], [t.tokenAddress, TOKEN_INFO]])).catch(() => []);
  bare.forEach((t, i) => { const uri = text(reads[i * 2]); if (uri) loadMetaFromUri(chain, t, uri); else if (!applyInfo(chain, t, tokenInfo(reads[i * 2 + 1]))) wantImage(chain, t.tokenAddress); });
 }
 onChange(chain);
}
// Every change marks the lists dirty for the next disk write.
function evmChanged(chain) { markDirty(); if (Date.now() - (demand[chain] || 0) < IDLE_STOP) rebuildRestored(chain); }

/** Live token data for the token page (fresh launchpad tokens OKX doesn't know yet): card fields, recent trades. */
export function evmToken(chain, address) {
 const item = live[chain]?.get(String(address).toLowerCase());
 if (!item) return null;
 return {item, trades: item.trades || [], book: item.book || null};
}

// ---- Token page from the stream (point: fresh launchpad tokens OKX doesn't index) --------------------------
// Stats, trades, holders and OHLC candles straight from the same on-chain data as the Trenches card. A viewed
// token stays tracked (and is never pruned) while its page is open.
const viewed = Object.fromEntries(Object.keys(CHAINS).map(c => [c, new Map()]));
const BAR_SECONDS = {'1s': 1, '15s': 15, '30s': 30, '1m': 60, '3m': 180, '5m': 300, '15m': 900, '30m': 1800, '1H': 3600, '2H': 7200, '4H': 14400, '6H': 21600, '12H': 43200, '1D': 86400, '1W': 604800, '1M': 2592000};
function changeSince(trades, ms, now) {
 const priced = trades.filter(t => t.price > 0);
 if (!priced.length) return undefined;
 const last = priced[priced.length - 1].price, start = now - ms;
 // Price at the window start = last trade before it; a token younger than the window compares with its first trade.
 const before = [...priced].reverse().find(t => t.time <= start) || priced[0];
 return String((last / before.price - 1) * 100);
}
export function evmTerminal(chain, address, kind, bar) {
 if (!CHAINS[chain]) return null;
 const token = String(address).toLowerCase(), item = live[chain].get(token);
 viewed[chain].set(token, Date.now());
 demand[chain] = Math.max(demand[chain] || 0, Date.now());
 if (!item) return null;
 const trades = item.trades || [], now = Date.now();
 if (kind === 'trade-pool') {
  const pool = item.poolRef;
  if (pool?.kind !== 'v4') return null;
  return {...pool, manager: pool.manager || CHAINS[chain].poolManager, createdBlock: item.createdBlock,
   tokenDecimals: item.decimals, quoteUsd: quoteUsd(chain,pool.quote)};
 }
 if (kind === 'active-curve') {
  const progress = Number(item.bondingPercent);
  return progress > 0 && progress < 100;
 }
 if (kind === 'stats') {
  const dayTrades = trades.filter(t => now - t.time <= 86400000);
  const coversDay = now - created(item) <= 86400000 || (trades[0] && now - trades[0].time >= 86400000);
  return [{price: item.priceUsd, marketCap: Number(item.market.marketCapUsd) > 0 ? item.market.marketCapUsd : undefined,
   volume24H: coversDay ? String(dayTrades.reduce((s, t) => s + (t.usd || 0), 0) || item.market.volumeUsd1h || 0) : undefined,
   holders: item.tags?.totalHolders, circSupply: item.supply ? String(item.supply) : undefined, audit: item.tags, bondingPercent: item.bondingPercent,
   priceChange5M: changeSince(trades, 300000, now), priceChange1H: changeSince(trades, 3600000, now), priceChange4H: changeSince(trades, 14400000, now), priceChange24H: changeSince(trades, 86400000, now), source: 'onchain'}];
 }
 if (kind === 'trades') {
  if (!trades.length) return null;
  // Graduated and quiet here (the stream followed its curve, not the DEX pool it moved to): the page reads the pool's
  // own trades instead of showing pre-graduation trades as the latest.
  if (item.bondingPercent === '100' && now - trades[trades.length - 1].time > 10 * 60_000) return null;
  return [...trades].reverse().slice(0, 100).map(t => ({id: t.id, type: t.buy ? 'buy' : 'sell', price: t.price != null ? String(t.price) : '', volume: t.usd != null ? String(t.usd) : '', time: String(t.time), userAddress: t.wallet || '',
   txHashUrl: t.tx, changedTokenInfo: [{amount: String(t.tokens), tokenContractAddress: token}]}));
 }
 if (kind === 'holders') {
  const book = item.book;
  if (!book || !(book.supply > 0)) return null;
  return [...book.balances].sort((a, b) => b[1] - a[1]).slice(0, 50).map(([wallet, amount]) => ({holderWalletAddress: wallet, holdAmount: String(amount), holdPercent: String(amount / book.supply * 100), totalPnlUsd: ''}));
 }
 if (kind === 'advanced') {
  const tg = item.tags || {};
  return [{top10HoldPercent: tg.top10HoldingsPercent, devHoldingPercent: tg.devHoldingsPercent, bundleHoldingPercent: tg.bundlersPercent, sniperHoldingPercent: tg.snipersPercent, tokenTags: []}];
 }
 if (kind === 'candles') {
  const seconds = BAR_SECONDS[bar] || 60, rows = [];
  let prevClose = null;
  for (const t of trades) {
   if (!(t.price > 0)) continue;
   const start = Math.floor(t.time / 1000 / seconds) * seconds * 1000, last = rows[rows.length - 1];
   if (last && last[0] === start) { last[2] = Math.max(last[2], t.price); last[3] = Math.min(last[3], t.price); last[4] = t.price; last[5] += t.tokens; last[6] += t.usd || 0; }
   else { const open = prevClose ?? t.price; rows.push([start, open, Math.max(open, t.price), Math.min(open, t.price), t.price, t.tokens, t.usd || 0]); }
   prevClose = t.price;
  }
  if (!rows.length) return null;
  return rows.map(r => [String(r[0]), String(r[1]), String(r[2]), String(r[3]), String(r[4]), String(r[5]), String(r[6]), '1']);
 }
 return null;
}

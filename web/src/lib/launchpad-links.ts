// Token page on the launchpad that launched it (Trenches card badge link). Only formats read from each launchpad's own
// site (2026-11-13); launchpads not listed have no link and keep the badge as a plain label.
const FLAP_CHAIN: Record<string, string> = {'56': 'bnb', '8453': 'base', '4663': 'robinhood'};
const BANKR_CHAIN: Record<string, string> = {'8453': 'base', '4663': 'robinhood'};
const RUNITUP_CHAIN: Record<string, string> = {'56': 'bnb', '4663': 'robinhood', '8453': 'base', '1': 'eth'};
const LINKS: Record<string, (a: string, chain: string) => string | undefined> = {
  'Pump.fun': a => `https://pump.fun/coin/${a}`,
  Bonk: a => `https://letsbonk.fun/token/${a}`,
  LaunchLab: a => `https://raydium.io/launchpad/token/?mint=${a}`,
  Bags: a => `https://bags.fm/${a}`,
  'Four.meme': a => `https://four.meme/token/${a}`,
  Flap: (a, c) => FLAP_CHAIN[c] ? `https://flap.sh/${FLAP_CHAIN[c]}/${a}` : undefined,
  Clanker: a => `https://www.clanker.world/clanker/${a}`,
  Zora: (a, c) => c === '8453' ? `https://zora.co/coin/base:${a}` : undefined,
  'O1 Launchpad': (a, c) => `https://launch.o1.exchange/token/${a}?chain=${c}`,
  'O1 Stocks': (a, c) => `https://launch.o1.exchange/token/${a}?chain=${c}`,
  TheStonks: a => `https://www.thestonks.exchange/token/${a}`,
  BaseStonk: a => `https://basestonk.io/tokens/${a}`,
  stonx: a => `https://stonx.ai/t/${a}`,
  Gang: a => `https://gang.fun/token/${a}`,
  Sender: a => `https://sender.family/token/${a}`,
  Stockereum: a => `https://stockereum.com/t/${a}`,
  pickhooks: a => `https://pickhooks.com/t/${a}`,
  RunItUp: (a, c) => RUNITUP_CHAIN[c] ? `https://www.runitup.family/token/${RUNITUP_CHAIN[c]}/${a}` : undefined,
  'feel.cash': (a, c) => c === '8453' ? `https://feel.cash/coins/base/${a}` : undefined,
  Bankr: (a, c) => BANKR_CHAIN[c] ? `https://bankr.bot/trade?out=${a}&chain=${BANKR_CHAIN[c]}` : undefined,
  Virtuals: a => `https://app.virtuals.io/prototypes/${a}`, // redirects to the agent page, launched or graduated
  Occupy: a => `https://occupy.virtuals.io/tokens/base/${a}`,
  Pons: (a, c) => c === '4663' ? `https://ponsfamily.com/launchpad/${a}` : undefined,
  'Pons V2': (a, c) => c === '4663' ? `https://ponsfamily.com/launchpad/${a}` : undefined,
  // Elysium launchpads (token links read from each site's own HTML, 2026-11-25).
  Montra: (a, c) => c === '99901' ? `https://montramarkets.xyz/token/${a}` : undefined,
  Volta: (a, c) => c === '99901' ? `https://www.volta.family/token/${a}` : undefined,
  ElysPump: (a, c) => c === '99901' ? `https://elyspump.fun/#/token/${a}` : undefined,
};
/** `direct` is a link the feed already carries (launchpads whose pages use their own ids, e.g. Pangea slugs). */
export function launchpadUrl(name: string | undefined, chain: string, address: string, direct?: string): string | undefined {
  if (direct && direct.startsWith('https://')) return direct;
  if (!name || !address) return undefined;
  return LINKS[name]?.(address, chain);
}

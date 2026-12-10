// Holder metrics computed from every token movement seen since a token's launch (stream-born tokens only),
// the same definitions terminals use:
//  holders  = wallets with a balance > 0
//  top10    = share of supply held by the 10 largest holders (curve/pool/contract accounts excluded)
//  dev      = share held by the creator and wallets that received the initial mint
//  bundlers = share held by non-dev wallets whose first buy landed in the launch slot/block
//  snipers  = share held by non-dev wallets whose first buy landed within the next few slots/blocks
// Insiders need wallet-funding analysis and are not computed (left to providers that report them).
export class HolderBook {
 constructor({supply, creator, launchMark, sniperWindow, exclude = []}) {
  this.supply = supply; this.creator = creator; this.launchMark = launchMark; this.sniperWindow = sniperWindow;
  this.exclude = new Set(exclude.filter(Boolean)); this.balances = new Map(); this.first = new Map(); this.devs = new Set(creator ? [creator] : []);
 }
 /** minted = received straight from the mint (initial supply): that wallet is the deployer side, not a buyer. */
 apply(wallet, delta, mark, minted = false) {
  if (!wallet || this.exclude.has(wallet) || !Number.isFinite(delta)) return;
  if (minted && delta > 0) this.devs.add(wallet);
  // Only early buyers are ever read (bundlers and snipers), so later wallets are not remembered.
  if (delta > 0 && mark <= this.launchMark + this.sniperWindow && !this.first.has(wallet)) this.first.set(wallet, mark);
  const next = (this.balances.get(wallet) || 0) + delta;
  if (next > this.supply * 1e-12) this.balances.set(wallet, next); else this.balances.delete(wallet);
 }
 stats() {
  if (!(this.supply > 0)) return {};
  const pct = v => String(Math.min(100, v / this.supply * 100));
  let bundlers = 0, snipers = 0;
  for (const [wallet, balance] of this.balances) {
   if (this.devs.has(wallet)) continue;
   const first = this.first.get(wallet);
   if (first === this.launchMark) bundlers += balance;
   else if (first !== undefined && first <= this.launchMark + this.sniperWindow) snipers += balance;
  }
  const top = [...this.balances.values()].sort((a, b) => b - a).slice(0, 10).reduce((s, v) => s + v, 0);
  return {
   totalHolders: String(this.balances.size), top10HoldingsPercent: pct(top), bundlersPercent: pct(bundlers), snipersPercent: pct(snipers),
   ...(this.devs.size ? {devHoldingsPercent: pct([...this.devs].reduce((s, w) => s + (this.balances.get(w) || 0), 0))} : {}),
  };
 }
}

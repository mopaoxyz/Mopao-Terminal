import {useEffect, useState} from "react";
import {createPortal} from "react-dom";
import {ArrowRight, Coins, Gift, Handshake, LoaderCircle, Lock, LockOpen, Plus, Wallet, X} from "lucide-react";
import {formatUnits, parseUnits} from "viem";
import {useStaker, type Staker} from "../lib/use-staker";
import "./staking.css";

/** Staking pools. Only the MOPAO pool has a contract; the others are announced but closed. */
const LIVE_POOL = "mopao";
const MOPAO = {symbol: "MOPAO", logo: "/mopao-token-logo.png"};
const USDG = {symbol: "USDG", logo: "/payment-assets/usdg.png"};
const PARTNER = {symbol: "Partner Token", logo: ""};

const show = (value: bigint, digits = 2) => Number(formatUnits(value, 18)).toLocaleString("en-US", {maximumFractionDigits: digits});
const day = (time: number) => new Date(time).toLocaleDateString("en-US", {month: "short", day: "numeric"});

type Apr = Record<number, number> | null;

const pools: {id: string; name: string; text: string; stake: typeof MOPAO; earn: typeof MOPAO; art: string; apr: Apr; badge?: string}[] = [
  {id: "mopao", name: "MOPAO Pool", text: "Stake MOPAO and earn more MOPAO.", stake: MOPAO, earn: MOPAO, art: "/staking/mopao.webp", apr: {0: 5, 30: 8, 90: 12, 180: 18}},
  {id: "usdg", name: "USDG Pool", text: "Stake USDG and earn MOPAO.", stake: USDG, earn: MOPAO, art: "/staking/usdg.webp", apr: {0: 1, 30: 2, 90: 3, 180: 4}},
  {id: "partner", name: "Partner Earn", text: "Stake MOPAO and earn tokens from a partner project.", stake: MOPAO, earn: PARTNER, art: "/staking/partner.webp", apr: null, badge: "Partner Rewards"},
  {id: "pstake", name: "Partner Stake", text: "Stake tokens from a partner project and earn MOPAO.", stake: PARTNER, earn: MOPAO, art: "/staking/pstake.webp", apr: null, badge: "MOPAO Rewards"},
];

const steps = [
  {icon: Wallet, title: "Connect Wallet", text: "Use your Mopao wallet, OKX, MetaMask or any other wallet on Robinhood Chain."},
  {icon: Coins, title: "Stake MOPAO", text: "Stay flexible, or lock longer for a higher rate."},
  {icon: Gift, title: "Claim Rewards", text: "Collect what you have earned from the same page."},
];

function Token({token, big}: {token: typeof MOPAO; big?: boolean}) {
  const className = "stk-token" + (big ? " is-big" : "");
  return token.logo ? <img className={className} src={token.logo} alt="" /> : <span className={className + " is-partner"}><Plus size={18} /></span>;
}

function WalletBar({staker, onChange}: {staker: Staker; onChange: () => void}) {
  if (!staker.address) return null;
  return (
    <div className="stk-wallet">
      <span>{staker.address.slice(0, 6)}...{staker.address.slice(-4)}<b>{staker.account ? show(staker.account.balance) + " MOPAO" : "..."}</b></span>
      <button type="button" className="stk-change" onClick={onChange}>Change Wallet</button>
    </div>
  );
}

function Positions({staker}: {staker: Staker}) {
  const positions = staker.account?.positions ?? [];
  if (!positions.length) return <p className="stk-empty">{!staker.address ? "Connect a wallet to see your stakes." : staker.loading ? "Loading..." : "You have no stakes yet."}</p>;
  return (
    <ul className="stk-positions">
      {positions.map(position => {
        const locked = position.unlockAt > Date.now();
        return (
          <li key={String(position.id)}>
            <div><small>{position.lockDays ? position.lockDays + " Days" : "Flexible"}</small><strong>{show(position.amount)} MOPAO</strong><small>{locked ? "Unlocks " + day(position.unlockAt) : "Unlocked"}</small></div>
            <div><small>Rewards</small><strong>{show(position.earned, 6)}</strong></div>
            <div className="stk-position-actions">
              <button type="button" disabled={Boolean(staker.busy) || position.earned === 0n} onClick={() => void staker.claim(position)}>{staker.busy === "claim-" + position.id ? <LoaderCircle size={14} className="animate-spin" /> : "Claim"}</button>
              <button type="button" className="is-quiet" disabled={Boolean(staker.busy) || locked} onClick={() => void staker.unstake(position)}>{staker.busy === "unstake-" + position.id ? <LoaderCircle size={14} className="animate-spin" /> : locked ? <Lock size={13} /> : "Unstake"}</button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Notice({staker}: {staker: Staker}) {
  if (staker.error) return <p className="stk-msg is-error" role="alert">{staker.error}</p>;
  if (staker.done) return <p className="stk-msg" role="status">{staker.done}</p>;
  return null;
}

type Mode = "Stake" | "My Stake";

function StakeSheet({pool, start, staker, onClose, onChangeWallet}: {pool: typeof pools[number]; start: Mode; staker: Staker; onClose: () => void; onChangeWallet: () => void}) {
  const [mode, setMode] = useState<Mode>(start);
  const [amount, setAmount] = useState("");
  const [lock, setLock] = useState(0);
  const live = pool.id === LIVE_POOL;
  const apr = pool.apr?.[lock];
  const staking = mode === "Stake";
  const balance = live ? staker.account?.balance ?? 0n : 0n;
  const wei = /\d/.test(amount) ? parseUnits(amount as `${number}`, 18) : 0n;
  // Only a same-token pool can be estimated: other rewards would need a price.
  const estimate = apr && pool.stake === pool.earn && Number(amount) > 0 ? Number(amount) * apr / 100 * (lock || 365) / 365 : null;
  const closed = live && staker.pool?.open === false;
  const blocked = !live ? "Coming Soon" : closed ? "Staking Is Paused" : !staker.address ? "Connect a Wallet" : wei === 0n ? "Enter an Amount" : wei > balance ? "Not Enough MOPAO" : "";
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  const submit = async () => { if (await staker.stake(wei, lock)) setAmount(""); };
  return createPortal(
    <div className="stk-veil" onClick={onClose}>
      <div className={"stk-modal is-" + pool.id} role="dialog" aria-modal="true" aria-label={pool.name} onClick={event => event.stopPropagation()}>
        <header>
          <img src={pool.art} alt="" />
          <div>
            <h2>{pool.name}</h2>
            <p>Stake {pool.stake.symbol}, earn {pool.earn.symbol}</p>
            <span>{apr ? <>Up to <b>{apr}%</b> APR</> : <b>{pool.badge}</b>}</span>
          </div>
          <button type="button" className="stk-close" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="stk-modal-body">
          {live && <WalletBar staker={staker} onChange={onChangeWallet} />}
          <div className="stk-switch">
            {(["Stake", "My Stake"] as const).map(item => <button type="button" key={item} aria-pressed={mode === item} onClick={() => { setMode(item); staker.clear(); }}>{item}</button>)}
          </div>
          {staking ? <>
            <div>
              <small className="stk-label">Choose a Term</small>
              <div className="stk-durations">
                {[0, 30, 90, 180].map(value => (
                  <button type="button" key={value} aria-pressed={lock === value} onClick={() => setLock(value)}>
                    {value ? <Lock size={13} /> : <LockOpen size={13} />}
                    <strong>{value ? value + " Days" : "Flexible"}</strong>
                    <span>{pool.apr ? pool.apr[value] + "%" : "Partner"}</span>
                  </button>
                ))}
              </div>
            </div>
            <div className="stk-input">
              <div className="stk-input-top"><small className="stk-label">Amount to Stake</small><small>Balance: {show(balance)}</small></div>
              <div className="stk-input-row">
                <input className="embedded-control" aria-label="Amount to Stake"inputMode="decimal" placeholder="0.00" value={amount} onChange={event => { if (/^\d*\.?\d{0,18}$/.test(event.target.value)) setAmount(event.target.value); }} />
                <strong><Token token={pool.stake} />{pool.stake.symbol}</strong>
              </div>
              <div className="stk-percents">{[25, 50, 75, 100].map(part => <button type="button" key={part} disabled={balance === 0n} onClick={() => setAmount(formatUnits(balance * BigInt(part) / 100n, 18))}>{part === 100 ? "Max" : part + "%"}</button>)}</div>
            </div>
            <div className="stk-reward">
              <Gift size={20} />
              <div>
                <small>{lock ? "You Earn Up to, After " + lock + " Days" : apr ? "You Earn Up to, at " + apr + "% APR" : "You Earn"}</small>
                <strong>{estimate !== null ? "≈ " + estimate.toLocaleString("en-US", {maximumFractionDigits: 2}) + " " + pool.earn.symbol : pool.apr && pool.stake !== pool.earn ? "Paid in " + pool.earn.symbol : pool.apr ? "Enter an amount" : "Set by Partner"}</strong>
              </div>
            </div>
            <dl>
              <div><dt>Unlocks</dt><dd>{lock ? "After " + lock + " days" : "Any time"}</dd></div>
              <div><dt>Reward Token</dt><dd>{pool.earn.symbol}</dd></div>
              <div><dt>Network</dt><dd>Robinhood Chain</dd></div>
            </dl>
            {live && staker.pool && !staker.pool.funded && <p className="stk-msg is-error">The reward pool is empty right now, so a stake earns nothing yet.</p>}
            <button type="button" className="stk-cta" disabled={Boolean(blocked) || Boolean(staker.busy)} onClick={() => void submit()}>
              {staker.busy === "stake" ? <><LoaderCircle size={15} className="animate-spin" /> Confirm in Your Wallet</> : blocked || "Stake MOPAO"}
            </button>
          </> : live ? <Positions staker={staker} /> : <p className="stk-empty">This pool is not open yet.</p>}
          {live && <Notice staker={staker} />}
        </div>
      </div>
    </div>,
    document.querySelector(".mopao-app") ?? document.body,
  );
}

export default function Staking() {
  const [open, setOpen] = useState<{pool: typeof pools[number]; start: Mode} | null>(null);
  const staker = useStaker();
  const [picking, setPicking] = useState(false);
  const openPool = (pool: typeof pools[number], start: Mode = "Stake") => { staker.clear(); setOpen({pool, start}); };
  const positions = (staker.address && staker.account?.positions) || [];
  const myStake = positions.reduce((sum, item) => sum + item.amount, 0n);
  const myRewards = positions.reduce((sum, item) => sum + item.earned, 0n);
  return (
    <div className="stk">
      <header className="stk-hero">
        <div className="stk-hero-copy">
          <span className="stk-kicker">Mopao Staking</span>
          <h1>Stake and Earn</h1>
          <p>Stake MOPAO on Robinhood Chain. Stay flexible, or lock longer for a higher rate.</p>
        </div>
        <img className="stk-art" src="/staking/hero.webp" alt="" />
      </header>

      <section className="stk-grid">
        {pools.map(pool => (
          <article key={pool.id} className={"stk-card is-" + pool.id}>
            <div className="stk-card-top">
              <span className="stk-badge">{pool.id !== LIVE_POOL ? "Coming Soon" : pool.apr ? "Up to " + pool.apr[180] + "% APR" : pool.badge}</span>
              {pool.art ? <img className="stk-render" src={pool.art} alt="" /> : <div className="stk-pair"><Token token={pool.stake} big /><Token token={pool.earn} big /></div>}
            </div>
            <div className="stk-body">
            <h2>{pool.name}</h2>
            <p>{pool.text}</p>
            <div className="stk-flow">
              <div><small>You Stake</small><strong><Token token={pool.stake} />{pool.stake.symbol}</strong></div>
              <ArrowRight size={16} />
              <div><small>You Earn</small><strong><Token token={pool.earn} />{pool.earn.symbol}</strong></div>
            </div>
            {pool.id === LIVE_POOL && myStake > 0n ? (
              <dl>
                <div><dt>My Stake</dt><dd>{show(myStake)} MOPAO</dd></div>
                <div><dt>My Rewards</dt><dd className="stk-apr">{show(myRewards, 4)} MOPAO</dd></div>
                <div><dt>Ready to Collect?</dt><dd><button type="button" className="stk-manage" onClick={() => openPool(pool, "My Stake")}>Claim or Unstake</button></dd></div>
              </dl>
            ) : (
              <dl>
                <div><dt>Flexible APR</dt><dd>{pool.apr ? "Up to " + pool.apr[0] + "%" : "Set by Partner"}</dd></div>
                <div><dt>Locked APR</dt><dd className="stk-apr">{pool.apr ? "Up to " + pool.apr[180] + "%" : "Set by Partner"}</dd></div>
                <div><dt>Terms</dt><dd className="stk-pills"><span><LockOpen size={11} />Flexible</span><span><Lock size={11} />Locked</span></dd></div>
              </dl>
            )}
            {pool.id !== LIVE_POOL || (staker.address && !picking) ? (
              <button type="button" className="stk-cta" onClick={() => openPool(pool)}>{pool.id === LIVE_POOL ? "Stake " + pool.stake.symbol : "Coming Soon"}</button>
            ) : picking ? (
              <div className="stk-connect">
                <small>Choose a wallet</small>
                <button type="button" className="stk-wallet" onClick={() => { setPicking(false); void staker.connect("mopao"); }}>
                  <img src="/mopao-token-logo.png" alt="" /><span>Mopao Wallet</span><ArrowRight size={15} />
                </button>
                {staker.wallets.map((wallet) => (
                  <button type="button" className="stk-wallet" key={wallet.connector.uid} onClick={() => { setPicking(false); void staker.connect("browser", wallet.connector); }}>
                    {wallet.icon ? <img src={wallet.icon} alt="" /> : <i><Wallet size={14} /></i>}<span>{wallet.name}</span><ArrowRight size={15} />
                  </button>
                ))}
                {!staker.wallets.length && <p>Using OKX or another wallet on your phone? Open app.mopao.xyz inside the wallet app's browser.</p>}
              </div>
            ) : (
              <button type="button" className="stk-cta" onClick={() => setPicking(true)}>Connect Wallet</button>
            )}
            {pool.id === LIVE_POOL && !open && !staker.address && <Notice staker={staker} />}
            </div>
          </article>
        ))}
      </section>

      <section className="stk-steps">
        {steps.map((step, index) => (
          <div key={step.title}>
            <span><step.icon size={18} /></span>
            <div><strong>{index + 1}. {step.title}</strong><p>{step.text}</p></div>
          </div>
        ))}
      </section>

      <section className="stk-collab">
        <span><Handshake size={22} /></span>
        <div><h2>List Your Token</h2><p>Put your project in front of MOPAO holders, or give your own holders a reason to stay.</p></div>
        <a href="/listing">Apply Now</a>
        <a className="is-quiet" href="/docs/list-your-token">Read the Guide</a>
      </section>

      {open && <StakeSheet pool={open.pool} start={open.start} staker={staker} onClose={() => setOpen(null)} onChangeWallet={() => { setOpen(null); setPicking(true); }} />}
    </div>
  );
}

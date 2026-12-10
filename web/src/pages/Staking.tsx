import {useEffect, useState} from "react";
import {createPortal} from "react-dom";
import {ArrowRight, Coins, Gift, Handshake, Lock, LockOpen, Plus, Wallet, X} from "lucide-react";
import "./staking.css";

/** Local preview of the staking pools (STAKING_PREVIEW). No contract exists: the APR values are drafts, not published terms. */
const MOPAO = {symbol: "MOPAO", logo: "/mopao-token-logo.png"};
const USDG = {symbol: "USDG", logo: "/payment-assets/usdg.png"};
const PARTNER = {symbol: "Partner Token", logo: ""};

type Apr = Record<number, number> | null;

const pools: {id: string; name: string; text: string; stake: typeof MOPAO; earn: typeof MOPAO; art: string; apr: Apr; badge?: string}[] = [
  {id: "mopao", name: "MOPAO Pool", text: "Stake MOPAO and earn more MOPAO.", stake: MOPAO, earn: MOPAO, art: "/staking/mopao.webp", apr: {0: 5, 30: 8, 90: 12, 180: 18}},
  {id: "usdg", name: "USDG Pool", text: "Stake USDG and earn MOPAO.", stake: USDG, earn: MOPAO, art: "/staking/usdg.webp", apr: {0: 1, 30: 2, 90: 3, 180: 4}},
  {id: "partner", name: "Partner Earn", text: "Stake MOPAO and earn a partner project's token.", stake: MOPAO, earn: PARTNER, art: "/staking/partner.webp", apr: null, badge: "Partner Rewards"},
  {id: "pstake", name: "Partner Stake", text: "Stake a partner project's token and earn MOPAO.", stake: PARTNER, earn: MOPAO, art: "/staking/pstake.webp", apr: null, badge: "MOPAO Rewards"},
];

/** What a project agrees to before its pool opens. */
const listingRules = [
  {title: "Bring the Rewards", text: "Minimum $150: at least $50 of your token and $100 of MOPAO."},
  {title: "Deposit Up Front", text: "All rewards go into the pool before it opens, then pay out day by day."},
  {title: "Run 14 Days or More", text: "Stakers get time to earn, so a pool cannot close early."},
  {title: "Pass the Mopao Scan", text: "No honeypot, no minting, and liquidity locked."},
];

const steps = [
  {icon: Wallet, title: "Pick a Pool", text: "Choose what you want to stake and what you want to earn."},
  {icon: Coins, title: "Stake", text: "Deposit from your Mopao wallet on Robinhood Chain."},
  {icon: Gift, title: "Claim Rewards", text: "Collect what you have earned from the same page."},
];

function Token({token, big}: {token: typeof MOPAO; big?: boolean}) {
  const className = "stk-token" + (big ? " is-big" : "");
  return token.logo ? <img className={className} src={token.logo} alt="" /> : <span className={className + " is-partner"}><Plus size={18} /></span>;
}

/** The stake sheet as it will work. Confirm stays off: there is no pool contract to send funds to. */
function StakeSheet({pool, onClose}: {pool: typeof pools[number]; onClose: () => void}) {
  const [mode, setMode] = useState<"Stake" | "Unstake">("Stake");
  const [amount, setAmount] = useState("");
  const [lock, setLock] = useState(0);
  const apr = pool.apr?.[lock];
  const staking = mode === "Stake";
  // Only a same-token pool can be estimated: other rewards would need a price.
  const estimate = apr && pool.stake === pool.earn && Number(amount) > 0 ? Number(amount) * apr / 100 * (lock || 365) / 365 : null;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="stk-veil" onClick={onClose}>
      <div className={"stk-modal is-" + pool.id} role="dialog" aria-modal="true" aria-label={pool.name} onClick={event => event.stopPropagation()}>
        <header>
          <img src={pool.art} alt="" />
          <div>
            <h2>{pool.name}</h2>
            <p>Stake {pool.stake.symbol}, earn {pool.earn.symbol}</p>
            <span>{apr ? <><b>{apr}%</b> APR</> : <b>{pool.badge}</b>}</span>
          </div>
          <button type="button" className="stk-close" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="stk-modal-body">
          <div className="stk-switch">
            {(["Stake", "Unstake"] as const).map(item => <button type="button" key={item} aria-pressed={mode === item} onClick={() => setMode(item)}>{item}</button>)}
          </div>
          {staking && <div>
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
          </div>}
          <div className="stk-input">
            <div className="stk-input-top"><small className="stk-label">Amount to {mode}</small><small>Balance: 0</small></div>
            <div className="stk-input-row">
              <input aria-label={"Amount to " + mode} inputMode="decimal" placeholder="0.00" value={amount} onChange={event => { if (/^\d*\.?\d*$/.test(event.target.value)) setAmount(event.target.value); }} />
              <strong><Token token={pool.stake} />{pool.stake.symbol}</strong>
            </div>
            <div className="stk-percents">{["25%", "50%", "75%", "Max"].map(chip => <button type="button" key={chip} disabled>{chip}</button>)}</div>
          </div>
          {staking && <div className="stk-reward">
            <Gift size={20} />
            <div>
              <small>{lock ? "You Earn After " + lock + " Days" : "You Earn Per Year"}</small>
              <strong>{estimate !== null ? "≈ " + estimate.toLocaleString("en-US", {maximumFractionDigits: 2}) + " " + pool.earn.symbol : pool.apr && pool.stake !== pool.earn ? "Paid in " + pool.earn.symbol : pool.apr ? "Enter an amount" : "Set by Partner"}</strong>
            </div>
          </div>}
          <dl>
            {staking && <div><dt>Unlocks</dt><dd>{lock ? "After " + lock + " days" : "Any time"}</dd></div>}
            {!staking && <div><dt>Staked</dt><dd>0 {pool.stake.symbol}</dd></div>}
            <div><dt>Reward Token</dt><dd>{pool.earn.symbol}</dd></div>
            <div><dt>Network</dt><dd>Robinhood Chain</dd></div>
          </dl>
          <button type="button" className="stk-cta" disabled>{mode} {pool.stake.symbol}</button>
          <p className="stk-note">Opening soon. No funds move in this preview.</p>
        </div>
      </div>
    </div>,
    document.querySelector(".mopao-app") ?? document.body,
  );
}

export default function Staking() {
  const [open, setOpen] = useState<typeof pools[number] | null>(null);
  return (
    <div className="stk">
      <header className="stk-hero">
        <div className="stk-hero-copy">
          <span className="stk-kicker">Mopao Staking</span>
          <h1>Stake and Earn</h1>
          <p>Four pools on Robinhood Chain. Stay flexible, or lock longer for a higher rate.</p>
        </div>
        <img className="stk-art" src="/staking/hero.webp" alt="" />
      </header>

      <section className="stk-grid">
        {pools.map(pool => (
          <article key={pool.id} className={"stk-card is-" + pool.id}>
            <div className="stk-card-top">
              <span className="stk-badge">{pool.apr ? "Up to " + pool.apr[180] + "% APR" : pool.badge}</span>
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
            <dl>
              <div><dt>Flexible APR</dt><dd>{pool.apr ? pool.apr[0] + "%" : "Set by Partner"}</dd></div>
              <div><dt>Locked APR</dt><dd className="stk-apr">{pool.apr ? pool.apr[30] + "% to " + pool.apr[180] + "%" : "Set by Partner"}</dd></div>
              <div><dt>Terms</dt><dd className="stk-pills"><span><LockOpen size={11} />Flexible</span><span><Lock size={11} />Locked</span></dd></div>
            </dl>
            <button type="button" className="stk-cta" onClick={() => setOpen(pool)}>Stake {pool.stake.symbol}</button>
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
        <a href="https://x.com/mopaoxyz" target="_blank" rel="noopener noreferrer">Message on X</a>
        <a className="is-quiet" href="https://t.me/mopaoxyz" target="_blank" rel="noopener noreferrer">Telegram</a>
        <ol className="stk-rules">
          {listingRules.map((rule, index) => <li key={rule.title}><b>{index + 1}</b><div><strong>{rule.title}</strong><p>{rule.text}</p></div></li>)}
        </ol>
      </section>

      {open && <StakeSheet pool={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

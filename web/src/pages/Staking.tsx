import {useEffect, useState} from "react";
import {createPortal} from "react-dom";
import {ArrowRight, Coins, Gift, Handshake, Lock, LockOpen, Plus, Wallet, X} from "lucide-react";
import "./staking.css";

/** Local preview of the staking pools (STAKING_PREVIEW). No contract exists: the APR values are drafts, not published terms. */
const MOPAO = {symbol: "MOPAO", logo: "/mopao-token-logo.png"};
const USDG = {symbol: "USDG", logo: "/payment-assets/usdg.png"};
const PARTNER = {symbol: "Partner Token", logo: ""};

type Apr = Record<number, number> | null;

const pools: {id: string; name: string; text: string; stake: typeof MOPAO; earn: typeof MOPAO; art: string; apr: Apr}[] = [
  {id: "mopao", name: "MOPAO Pool", text: "Stake MOPAO and earn more MOPAO.", stake: MOPAO, earn: MOPAO, art: "/staking/mopao.webp", apr: {0: 5, 30: 8, 90: 12, 180: 18}},
  {id: "usdg", name: "USDG Pool", text: "Stake USDG and earn MOPAO.", stake: USDG, earn: MOPAO, art: "/staking/usdg.webp", apr: {0: 1, 30: 2, 90: 3, 180: 4}},
  {id: "partner", name: "Partner Pool", text: "Stake MOPAO and earn tokens from projects we collaborate with.", stake: MOPAO, earn: PARTNER, art: "/staking/partner.webp", apr: null},
];

const steps = [
  {icon: Wallet, title: "Pick a pool", text: "Choose what you want to stake and what you want to earn."},
  {icon: Coins, title: "Stake", text: "Deposit from your Mopao wallet on Robinhood Chain."},
  {icon: Gift, title: "Claim rewards", text: "Collect what you have earned from the same page."},
];

function Token({token, big}: {token: typeof MOPAO; big?: boolean}) {
  const className = "stk-token" + (big ? " is-big" : "");
  return token.logo ? <img className={className} src={token.logo} alt="" /> : <span className={className + " is-partner"}><Plus size={18} /></span>;
}

/** The stake sheet as it will work. Confirm stays off: there is no pool contract to send funds to. */
function StakeSheet({pool, onClose}: {pool: typeof pools[number]; onClose: () => void}) {
  const [mode, setMode] = useState<"Stake" | "Unstake">("Stake");
  const [amount, setAmount] = useState("");
  const [term, setTerm] = useState<"Flexible" | "Locked">("Flexible");
  const [days, setDays] = useState(30);
  const lock = term === "Flexible" ? 0 : days;
  const apr = pool.apr?.[lock];
  // Only a same-token pool can be estimated: other rewards would need a price.
  const estimate = apr && pool.stake === pool.earn && Number(amount) > 0 ? Number(amount) * apr / 100 * (lock || 365) / 365 : null;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);
  return createPortal(
    <div className="stk-veil" onClick={onClose}>
      <div className={"stk-sheet is-" + pool.id} role="dialog" aria-modal="true" aria-label={pool.name} onClick={event => event.stopPropagation()}>
        <header>
          <Token token={pool.stake} big />
          <div><h2>{pool.name}</h2><p>Earn {pool.earn.symbol}</p></div>
          <button type="button" className="stk-close" aria-label="Close" onClick={onClose}><X size={16} /></button>
        </header>
        <div className="stk-tabs">
          {(["Stake", "Unstake"] as const).map(item => <button type="button" key={item} aria-pressed={mode === item} onClick={() => setMode(item)}>{item}</button>)}
        </div>
        {mode === "Stake" && <div className="stk-terms">
          {(["Flexible", "Locked"] as const).map(item => (
            <button type="button" key={item} aria-pressed={term === item} onClick={() => setTerm(item)}>
              <strong>{item === "Flexible" ? <LockOpen size={14} /> : <Lock size={14} />}{item}</strong>
              <span>{item === "Flexible" ? "Unstake any time" : "Higher reward for a fixed time"}</span>
            </button>
          ))}
        </div>}
        {mode === "Stake" && term === "Locked" && <div className="stk-chips">
          {[30, 90, 180].map(value => <button type="button" key={value} aria-pressed={days === value} onClick={() => setDays(value)}>{value} days</button>)}
        </div>}
        <label className="stk-amount">
          <span>Amount to {mode.toLowerCase()}</span>
          <div>
            <input inputMode="decimal" placeholder="0.0" value={amount} onChange={event => { if (/^\d*\.?\d*$/.test(event.target.value)) setAmount(event.target.value); }} />
            <strong><Token token={pool.stake} />{pool.stake.symbol}</strong>
          </div>
        </label>
        <div className="stk-chips is-four">{["25%", "50%", "75%", "Max"].map(chip => <button type="button" key={chip} disabled>{chip}</button>)}</div>
        <dl>
          <div><dt>Reward token</dt><dd>{pool.earn.symbol}</dd></div>
          <div><dt>APR</dt><dd className="stk-apr">{apr ? apr + "%" : "Set by partner"}</dd></div>
          {estimate !== null && mode === "Stake" && <div><dt>Estimated reward {lock ? "after " + lock + " days" : "per year"}</dt><dd>{estimate.toLocaleString("en-US", {maximumFractionDigits: 2})} {pool.earn.symbol}</dd></div>}
          {mode === "Stake" && <div><dt>Lock</dt><dd>{term === "Flexible" ? "None" : days + " days"}</dd></div>}
          <div><dt>Network</dt><dd>Robinhood Chain</dd></div>
        </dl>
        <button type="button" className="stk-cta" disabled>{mode} {pool.stake.symbol}</button>
        <p className="stk-note">Preview only, no funds move.</p>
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
          <h1>Stake and earn</h1>
          <p>Three pools on Robinhood Chain. Stay flexible, or lock longer for a higher rate.</p>
        </div>
        <img className="stk-art" src="/staking/hero.webp" alt="" />
      </header>

      <section className="stk-grid">
        {pools.map(pool => (
          <article key={pool.id} className={"stk-card is-" + pool.id}>
            <div className="stk-card-top">
              <span className="stk-badge">{pool.apr ? "Up to " + pool.apr[180] + "% APR" : "Partner rewards"}</span>
              {pool.art ? <img className="stk-render" src={pool.art} alt="" /> : <div className="stk-pair"><Token token={pool.stake} big /><Token token={pool.earn} big /></div>}
            </div>
            <div className="stk-body">
            <h2>{pool.name}</h2>
            <p>{pool.text}</p>
            <div className="stk-flow">
              <div><small>You stake</small><strong><Token token={pool.stake} />{pool.stake.symbol}</strong></div>
              <ArrowRight size={16} />
              <div><small>You earn</small><strong><Token token={pool.earn} />{pool.earn.symbol}</strong></div>
            </div>
            <dl>
              <div><dt>Flexible APR</dt><dd>{pool.apr ? pool.apr[0] + "%" : "Set by partner"}</dd></div>
              <div><dt>Locked APR</dt><dd className="stk-apr">{pool.apr ? pool.apr[30] + "% to " + pool.apr[180] + "%" : "Set by partner"}</dd></div>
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
        <div><h2>Want to run a pool with us?</h2><p>Projects can reward MOPAO stakers with their own token. Send us a message.</p></div>
        <a href="https://x.com/mopaoxyz" target="_blank" rel="noopener noreferrer">Message on X</a>
        <a className="is-quiet" href="https://t.me/mopaoxyz" target="_blank" rel="noopener noreferrer">Telegram</a>
      </section>

      {open && <StakeSheet pool={open} onClose={() => setOpen(null)} />}
    </div>
  );
}

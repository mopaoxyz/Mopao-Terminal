/**
 * Learn: every explainer in MOPAO on one page. Stored content only, nothing to wait for.
 * Each Explain popup links here with #topic, so this page also works as a glossary.
 */
import { useEffect } from "react";
import { useLocation } from "react-router-dom";
import { BookOpen } from "lucide-react";
import { EXPLAINERS, LEARN_GROUPS, type ExplainTopic, type Tone } from "../lib/explainers";
import { Card } from "../components/ui/Card";
import { MopaoMark } from "../components/ui/MopaoMark";
import { PageHeader } from "../components/ui/PageHeader";

const TONE: Record<Tone, string> = { down: "#ef6f6f", gold: "#e7c46a", up: "#6fd39c", blue: "#8fb7ff" };

export default function Learn() {
  const { hash } = useLocation();
  const renderTopicCard = (t: ExplainTopic) => {
    const ex = EXPLAINERS[t];
    return (
      <Card key={t} id={t} className="scroll-mt-24 transition-shadow">
        <div className="font-display text-[19px] font-medium leading-tight">{ex.title}</div>
        <p className="mt-2 text-[13px] leading-relaxed text-ink-2">{ex.what}</p>
        {ex.scale && (
          <div className="mt-3">
            <div className="flex h-1.5 gap-[3px]">
              {ex.scale.zones.map((z) => (
                <div key={z.label} className="h-full rounded-full" style={{ flex: (Math.min(z.to, ex.scale!.max) - Math.max(z.from, ex.scale!.min)) || 1, background: TONE[z.tone], opacity: 0.7 }} />
              ))}
            </div>
            <div className="mt-1.5 flex justify-between gap-2 font-mono text-[10px] text-ink-3">
              {ex.scale.zones.map((z) => <span key={z.label}>{z.label}</span>)}
            </div>
          </div>
        )}
        <div className="mt-3.5 text-[10.5px] uppercase tracking-wider text-ink-3">How to read it</div>
        <ul className="mt-1.5 space-y-1.5">
          {ex.howToRead.map((line) => (
            <li key={line} className="flex gap-2 text-[12.5px] leading-relaxed text-ink-2"><span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-gold" />{line}</li>
          ))}
        </ul>
        <div className="mt-3.5 text-[10.5px] uppercase tracking-wider text-ink-3">What moves it</div>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {ex.moves.map((move) => <span key={move} className="glass-2 pill px-2.5 py-1 text-[11.5px] text-ink-2">{move}</span>)}
        </div>
      </Card>
    );
  };

  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    if (!el) return;
    const t = setTimeout(() => el.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
    return () => clearTimeout(t);
  }, [hash]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow={<><BookOpen size={13} /> Field guide</>}
        title={<>What every number <span className="text-glow">actually means.</span></>}
        description={<>The same explainers you get from any Explain button, in one place. Plain language, simple thresholds, and what tends to move each one.</>}
        action={<MopaoMark size={60} className="hidden shrink-0 rounded-full sm:block" />}
      />

      <section id="robinhood-chain-guide" className="scroll-mt-24">
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <div className="text-[10px] font-semibold uppercase tracking-[0.16em] text-up">MOPAO market guide</div>
            <h2 className="mt-1 font-display text-[22px] font-medium tracking-tight">Robinhood Chain</h2>
          </div>
          <span className="pill border border-line px-2.5 py-1 font-mono text-[10px] text-ink-3">Chain 4663</span>
        </div>
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
          <Card>
            <div className="font-display text-[16px] font-medium">New Listing → All Market</div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">New pools first discovered by MOPAO appear in New Listing for 24 hours, then move to All Market. Active archived pools stay listed while liquidity remains.</p>
          </Card>
          <Card>
            <div className="font-display text-[16px] font-medium">Read a pool</div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">A pool is a trading pair. Price is shown in USD; the pair shows the assets being traded. Liquidity measures funds available in that pool. Market cap and FDV appear when reported.</p>
          </Card>
          <Card>
            <div className="font-display text-[16px] font-medium">MOPAO Listed</div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">The badge marks projects selected for the MOPAO directory. It records a listing decision, not a security audit or a promise of returns.</p>
          </Card>
          <Card>
            <div className="font-display text-[16px] font-medium">Swap on Robinhood Chain</div>
            <p className="mt-2 text-[12.5px] leading-relaxed text-ink-2">Open a pool, choose the token and amount to pay with, review the quote and slippage, then confirm the transaction in your wallet.</p>
          </Card>
        </div>
      </section>

      <nav className="-mx-1 flex flex-wrap gap-2 px-1" aria-label="Topics">
        <a href="#robinhood-chain-guide" className="glass-2 pill px-3 py-1.5 text-[12px] text-ink-2 hover:border-gold/40 hover:text-ink">Robinhood Chain</a>
        {LEARN_GROUPS.map((g) => (
          <a key={g.title} href={`#group-${g.topics[0]}`} className="glass-2 pill px-3 py-1.5 text-[12px] text-ink-2 hover:border-gold/40 hover:text-ink">{g.title}</a>
        ))}
      </nav>

      {LEARN_GROUPS.map((g) => (
        <section key={g.title} id={`group-${g.topics[0]}`} className="scroll-mt-24">
          <h2 className="mb-3 text-[11.5px] uppercase tracking-wider text-ink-3">{g.title}</h2>
          <div className="grid gap-4 md:grid-cols-2 md:items-start">
            <div className="space-y-4">{g.topics.filter((_, index) => index % 2 === 0).map(renderTopicCard)}</div>
            <div className="space-y-4">{g.topics.filter((_, index) => index % 2 === 1).map(renderTopicCard)}</div>
          </div>
        </section>
      ))}
    </div>
  );
}

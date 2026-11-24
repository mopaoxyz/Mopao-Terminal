import { BadgeCheck, Sparkles } from "lucide-react";
import { PageHeader } from "../components/ui/PageHeader";

export default function Keys() {
  return (
    <div className="space-y-7 pb-5">
      <PageHeader
        eyebrow={<><Sparkles size={13} /> MOPAO TERMINAL · ANALYST ACCESS</>}
        title={<>Market insight, <span className="text-glow">in progress.</span></>}
        description="Mopao Terminal is preparing its BSC market data and token access setup."
      />
      <section className="glass max-w-3xl p-5 sm:p-7" aria-labelledby="access-title">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-gold-dim text-gold"><BadgeCheck size={17} /></span>
          <div>
            <h2 id="access-title" className="text-[15px] font-semibold text-ink">Token access will be announced later</h2>
            <p className="mt-2 text-[12px] leading-relaxed text-ink-3">The Mopao token contract and Analyst access rules have not been finalized. Wallet verification will be added after the BSC setup is ready.</p>
            <p className="mt-3 text-[12px] leading-relaxed text-ink-3">Wallet verification and token-gated Analyst access are unavailable until the BSC setup is ready.</p>
          </div>
        </div>
      </section>
    </div>
  );
}

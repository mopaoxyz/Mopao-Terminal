import { Link } from "react-router-dom";
import { MopaoMark } from "./ui/MopaoMark";

const env = import.meta.env;
const links = {
  website: env.VITE_MOPAO_WEBSITE_URL?.trim() || "",
  x: env.VITE_MOPAO_X_URL?.trim() || "",
  telegram: env.VITE_MOPAO_TELEGRAM_URL?.trim() || "",
  docs: env.VITE_MOPAO_DOCS_URL?.trim() || "",
};

function FooterLink({ label, href }: { label: string; href?: string }) {
  if (!href) return <span className="cursor-default text-ink-3/70" aria-disabled="true" title={`${label} link has not been configured yet`}>{label}</span>;
  const external = /^https:\/\//i.test(href);
  return external
    ? <a href={href} target="_blank" rel="noreferrer" className="text-ink-2 transition-colors hover:text-ink">{label}</a>
    : <Link to={href} className="text-ink-2 transition-colors hover:text-ink">{label}</Link>;
}

export function Footer() {
  return <footer className="mt-9 border-t border-line pt-6 text-[12px]">
    <div className="grid grid-cols-2 gap-x-6 gap-y-6 pb-6 sm:grid-cols-[minmax(220px,280px)_130px_150px] sm:items-start sm:gap-8">
      <div className="col-span-2 max-w-sm sm:col-span-1">
        <Link to="/" className="inline-flex items-center gap-2.5">
          <MopaoMark size={32} glow={false} />
          <span className="leading-none"><span className="block font-display text-[14px] font-semibold tracking-[0.16em] text-ink">MOPAO</span><span className="mt-1 block text-[8px] uppercase tracking-[0.24em] text-ink-3">Terminal</span></span>
        </Link>
        <p className="mt-3 max-w-md text-[11.5px] leading-relaxed text-ink-3">A crypto market terminal being prepared for BNB Smart Chain.</p>
      </div>

      <section aria-labelledby="footer-about">
        <h2 id="footer-about" className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-3">About</h2>
        <div className="flex flex-col items-start gap-2">
          <FooterLink label="Website" href={links.website} />
          <FooterLink label="Telegram" href={links.telegram} />
          <FooterLink label="X" href={links.x} />
        </div>
      </section>
      <section aria-labelledby="footer-resources">
        <h2 id="footer-resources" className="mb-2.5 text-[10px] font-semibold uppercase tracking-[0.14em] text-ink-3">Resources</h2>
        <div className="flex flex-col items-start gap-2">
          <FooterLink label="Guide" href="/learn" />
          <FooterLink label="Docs" href={links.docs} />
          <FooterLink label="Apply for Listing" href="/mopao-listing" />
          <FooterLink label="Badge" href="/badge" />
        </div>
      </section>
    </div>
    <div className="border-t border-line py-3.5 text-[10px] leading-relaxed text-ink-3"><span>© {new Date().getFullYear()} Mopao Terminal</span></div>
  </footer>;
}

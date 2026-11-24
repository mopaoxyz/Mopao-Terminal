import clsx from "clsx";

/** Mopao's bun mascot mark, simplified for small terminal UI sizes. */
export function MopaoMark({ size = 96, glow = true, thinking = false, className }: { size?: number; glow?: boolean; thinking?: boolean; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={clsx("relative inline-grid shrink-0 place-items-center", className)}
      style={{ width: size, height: size }}
    >
      {glow && <span className={clsx("absolute inset-0 rounded-full", thinking && "animate-pulse")} style={{ background: "radial-gradient(circle, rgba(242,184,100,0.22), rgba(242,184,100,0.04) 54%, transparent 72%)", filter: "blur(7px)" }} />}
      <img src={thinking ? "/themes/light/bao-thinking.webp" : "/themes/light/bao-head.webp"} alt="" aria-hidden="true" draggable={false} className={clsx("relative h-full w-full object-contain drop-shadow-[0_3px_6px_rgba(120,70,30,0.18)]", thinking && "animate-pulse")} />
    </span>
  );
}

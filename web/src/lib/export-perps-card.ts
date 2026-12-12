/**
 * The Perps PnL picture, drawn in the browser. Dark with the return as the headline,
 * so it reads differently from the orange spot card at a glance.
 */
export type PerpsCard = { symbol: string; long: boolean; leverage: number; pnl: number; percent: number | null; entry: string; now: string; logos: string[]; closed?: boolean };

const load = async (src: string, crossOrigin = false) => {
  const image = new Image();
  if (crossOrigin) image.crossOrigin = "anonymous";
  image.src = src;
  await image.decode();
  return image;
};

/** The first logo that loads, or null. */
const firstLogo = async (sources: string[]) => {
  for (const src of sources) {
    const image = await load(src, true).catch(() => null);
    if (image) return image;
  }
  return null;
};

const signed = (n: number) => (n > 0 ? "+" : n < 0 ? "−" : "");
/** Cents normally, four decimals under one cent so a small amount does not read as zero. */
const amount = (n: number) => {
  const digits = n !== 0 && Math.abs(n) < 0.01 ? 4 : 2;
  return Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
};

export async function drawPerpsCard(card: PerpsCard): Promise<HTMLCanvasElement> {
  const up = card.pnl >= 0;
  const [logo, art, coin] = await Promise.all([load("/mopao-token-logo.png"), load(up ? "/perps-card-win.webp" : "/pnl-card-coins.webp"), firstLogo(card.logos)]);
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 900;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Image export is unavailable in this browser.");

  const bright = up ? "#3dffa0" : "#ff6b7d";
  const rgb = up ? "61,255,160" : "255,107,125";
  const soft = "rgba(255, 165, 92,.62)";
  const font = (size: number, weight: number) => { ctx.font = `${weight} ${size}px Inter, Arial, sans-serif`; };
  const text = (value: string, x: number, y: number, size: number, color: string, weight = 700) => { font(size, weight); ctx.fillStyle = color; ctx.fillText(value, x, y); };
  const box = (x: number, y: number, w: number, h: number, r: number) => { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); };
  const circle = (image: HTMLImageElement, x: number, y: number, r: number) => {
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(image, x - r, y - r, r * 2, r * 2); ctx.restore();
  };

  // Night purple, with a grid like a chart.
  const sky = ctx.createLinearGradient(0, 0, 1600, 900);
  sky.addColorStop(0, "#0f0d0b");
  sky.addColorStop(1, "#27221c");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, 1600, 900);
  ctx.strokeStyle = "rgba(255,255,255,.045)";
  ctx.lineWidth = 2;
  for (let x = 80; x < 1600; x += 120) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 900); ctx.stroke(); }
  for (let y = 90; y < 900; y += 120) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1600, y); ctx.stroke(); }

  const glow = ctx.createRadialGradient(1200, 430, 0, 1200, 430, 620);
  glow.addColorStop(0, `rgba(${rgb},.30)`);
  glow.addColorStop(0.5, "rgba(255, 164, 90,.16)");
  glow.addColorStop(1, "rgba(255, 164, 90,0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, 1600, 900);

  // Candles climbing for a profit, falling for a loss. Decoration only, not market data.
  const heights = [52, 80, 44, 96, 70, 118, 60, 104, 88, 136, 76, 124];
  heights.forEach((height, i) => {
    const x = 760 + i * 70;
    const base = up ? 850 - i * 42 : 388 + i * 42;
    const green = (i % 4 === 2) !== up;
    ctx.fillStyle = green ? "rgba(61,255,160,.17)" : "rgba(255,107,125,.17)";
    ctx.fillRect(x + 17, base - height - 28, 4, height + 56);
    box(x, base - height, 38, height, 7);
    ctx.fill();
  });

  const artSize = up ? 790 : 520;
  const artHeight = artSize * (art.height / art.width);
  ctx.save();
  ctx.shadowColor = "rgba(0,0,0,.45)";
  ctx.shadowBlur = 50;
  ctx.shadowOffsetY = 24;
  ctx.drawImage(art, 1200 - artSize / 2, 480 - artHeight / 2, artSize, artHeight);
  ctx.restore();

  const left = 90;
  circle(logo, left + 30, 100, 30);
  text("Mopao", left + 78, 113, 36, "#fff", 800);
  const brand = ctx.measureText("Mopao ").width;
  text("Perps", left + 78 + brand, 113, 36, "#ffa55c", 800);

  if (coin) circle(coin, left + 40, 232, 40);
  else {
    ctx.fillStyle = "rgba(255,255,255,.14)";
    ctx.beginPath(); ctx.arc(left + 40, 232, 40, 0, Math.PI * 2); ctx.fill();
    ctx.textAlign = "center"; text(card.symbol.slice(0, 2), left + 40, 244, 32, "#fff", 800); ctx.textAlign = "left";
  }
  const pair = `${card.symbol}-PERP`;
  let size = 56;
  for (font(size, 900); size > 30 && ctx.measureText(pair).width > 400; ) font((size -= 4), 900);
  text(pair, left + 100, 252, size, "#fff", 900);
  const pillX = left + 124 + ctx.measureText(pair).width;
  const tag = `${card.long ? "LONG" : "SHORT"} ${card.leverage}x`;
  font(30, 900);
  const tagWidth = ctx.measureText(tag).width + 44;
  box(pillX, 204, tagWidth, 58, 29);
  ctx.fillStyle = card.long ? "#3dffa0" : "#ff6b7d";
  ctx.fill();
  text(tag, pillX + 22, 244, 30, card.long ? "#032616" : "#37030a", 900);

  const headline = card.percent === null ? `${signed(card.pnl)}$${amount(card.pnl)}` : `${signed(card.percent)}${Math.abs(card.percent).toLocaleString("en-US", { maximumFractionDigits: Math.abs(card.percent) >= 1000 ? 0 : 2 })}%`;
  let big = 200;
  for (font(big, 900); big > 80 && ctx.measureText(headline).width > 700; ) font((big -= 6), 900);
  ctx.save();
  ctx.shadowColor = `rgba(${rgb},.55)`;
  ctx.shadowBlur = 48;
  text(headline, left - 6, 498, big, bright, 900);
  ctx.restore();
  if (card.percent !== null) text(`${signed(card.pnl)}$${amount(card.pnl)}`, left, 590, 62, "#fff", 800);

  [["Entry Price", card.entry], [card.closed ? "Exit Price" : "Price Now", card.now]].forEach(([label, value], i) => {
    const x = left + i * 322;
    box(x, 668, 298, 130, 22);
    ctx.fillStyle = "rgba(255,255,255,.07)";
    ctx.fill();
    ctx.strokeStyle = "rgba(255,255,255,.13)";
    ctx.stroke();
    text(label, x + 26, 714, 27, soft, 600);
    text(value, x + 26, 768, 42, "#fff", 800);
  });
  text("app.mopao.xyz/perps", left, 856, 28, soft, 700);
  return canvas;
}

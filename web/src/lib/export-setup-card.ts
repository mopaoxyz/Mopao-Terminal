/** A Mopao AI Perps setup as a picture to share, drawn in the browser. Cream and orange, the brand colours. */
export type SetupCard = {
  symbol: string; long: boolean; interval: string; entry: string; stop: string; tp1: string; tp2: string;
  levels: { entry: [number, number]; stop: number; tp1: number; tp2: number };
  candles: { o: number; h: number; l: number; c: number }[];
};

export async function drawSetupCard(card: SetupCard): Promise<HTMLCanvasElement> {
  const logo = new Image();
  logo.src = "/mopao-token-logo.png";
  await logo.decode();
  await document.fonts.ready;
  const canvas = document.createElement("canvas");
  canvas.width = 1600;
  canvas.height = 900;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw Error("Image export is unavailable in this browser.");
  const ink = "#241a12", soft = "#7a6a5a", orange = "#ff7a1a", up = "#1a9d5c", down = "#d9463e";
  const text = (value: string, x: number, y: number, size: number, color: string, weight = 700) => { ctx.font = `${weight} ${size}px Outfit, Inter, Arial, sans-serif`; ctx.fillStyle = color; ctx.fillText(value, x, y); };

  ctx.fillStyle = "#fbf4e8";
  ctx.fillRect(0, 0, 1600, 900);
  ctx.drawImage(logo, 80, 64, 84, 84);
  text("Mopao AI", 184, 104, 40, ink, 800);
  text("Perps setup", 184, 142, 28, soft, 500);

  text(`${card.symbol} ${card.long ? "LONG" : "SHORT"}`, 80, 270, 92, card.long ? up : down, 900);
  text(`${card.interval} chart`, 84, 316, 30, soft, 500);
  const rows: [string, string, string][] = [["Entry zone", card.entry, orange], ["Stop loss", card.stop, down], ["Take profit 1", card.tp1, up], ["Take profit 2", card.tp2, up]];
  rows.forEach(([label, value, color], i) => {
    const y = 400 + i * 108;
    text(label, 80, y, 28, soft, 500);
    text(value, 80, y + 48, 44, color, 800);
  });

  const left = 720, top = 120, width = 800, height = 640;
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.roundRect(left - 24, top - 24, width + 48, height + 48, 32);
  ctx.fill();
  const { entry, stop, tp1, tp2 } = card.levels;
  const all = [...card.candles.flatMap((c) => [c.h, c.l]), ...entry, stop, tp1, tp2];
  const min = Math.min(...all), max = Math.max(...all), span = max - min || 1;
  const py = (value: number) => top + 16 + (1 - (value - min) / span) * (height - 32);
  ctx.fillStyle = "rgba(255,122,26,.18)";
  ctx.fillRect(left, py(entry[1]), width, Math.max(4, py(entry[0]) - py(entry[1])));
  const step = width / Math.max(1, card.candles.length);
  card.candles.forEach((c, i) => {
    const x = left + i * step + step / 2;
    ctx.fillStyle = ctx.strokeStyle = c.c >= c.o ? up : down;
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(x, py(c.h)); ctx.lineTo(x, py(c.l)); ctx.stroke();
    ctx.fillRect(x - step * 0.32, py(Math.max(c.o, c.c)), step * 0.64, Math.max(2, Math.abs(py(c.o) - py(c.c))));
  });
  ctx.setLineDash([12, 10]);
  ([[stop, down], [tp1, up], [tp2, up]] as const).forEach(([value, color]) => {
    ctx.strokeStyle = color; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(left, py(value)); ctx.lineTo(left + width, py(value)); ctx.stroke();
  });
  ctx.setLineDash([]);

  text("app.mopao.xyz/analyst", 80, 848, 30, orange, 800);
  text("Mechanical levels that can be wrong. Not financial advice.", 720, 848, 26, soft, 500);
  return canvas;
}

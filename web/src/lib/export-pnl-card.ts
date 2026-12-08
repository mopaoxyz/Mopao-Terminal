/** A shareable picture of one position, drawn in the browser: no wallet data leaves the device. */
export type PnlCard = {symbol: string; network: string; closed: boolean; pnl: number; percent: number | null; bought: number | null; sold: number | null; value: number | null; tokenLogo?: string | null; demo?: boolean};

const money = (n: number | null) => n === null ? 'Unavailable' : '$' + Math.abs(n).toLocaleString('en-US', {minimumFractionDigits: 2, maximumFractionDigits: 2});
const sign = (n: number) => n > 0 ? '+' : n < 0 ? '−' : '';

const NETWORK_LOGOS: Record<string, string> = {'Robinhood Chain': '/networks/robinhood.png', Elysium: '/networks/elysium.png', Solana: '/networks/solana.png', 'BNB Chain': '/networks/bsc.svg', Base: '/networks/base.png', Ethereum: '/networks/ethereum.png'};

const load = async (src: string) => { const image = new Image(); image.src = src; await image.decode(); return image; };

/** A logo from another site must allow cross-origin use, or the canvas could not be saved. */
const loadTokenLogo = async (src?: string | null) => {
  if (!src) return null;
  const image = new Image(); image.crossOrigin = 'anonymous'; image.src = src;
  return image.decode().then(() => image, () => null);
};

export async function drawPnlCard(card: PnlCard): Promise<HTMLCanvasElement> {
  const up = card.pnl >= 0;
  const [background, logo, art] = await Promise.all([load('/pnl-card-bg.webp'), load('/mopao-token-logo.png'), load(up ? '/pnl-card-mascot.webp' : '/pnl-card-coins.webp')]);
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1600; canvas.height = 900;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image export is unavailable in this browser.');
  const white = '#ffffff', soft = 'rgba(255,255,255,.82)';

  const font = (size: number, weight: number) => { ctx.font = `${weight} ${size}px Inter, Arial, sans-serif`; };
  const text = (value: string, x: number, y: number, size: number, color: string, weight = 600) => { font(size, weight); ctx.fillStyle = color; ctx.fillText(value, x, y); };
  const fit = (value: string, size: number, weight: number, width: number) => { font(size, weight); while (size > 20 && ctx.measureText(value).width > width) { size -= 4; font(size, weight); } return size; };
  const linear = (x0: number, y0: number, x1: number, y1: number, from: string, to: string) => { const g = ctx.createLinearGradient(x0, y0, x1, y1); g.addColorStop(0, from); g.addColorStop(1, to); return g; };
  // The glass ribbons, deepened to a rich orange so white type stands out.
  ctx.drawImage(background, 0, 0, 1600, 900);
  ctx.globalCompositeOperation = 'multiply'; ctx.fillStyle = linear(0, 900, 1600, 0, '#e84a00', '#ffab3d'); ctx.fillRect(0, 0, 1600, 900);
  ctx.globalCompositeOperation = 'source-over';
  const halo = ctx.createRadialGradient(1220, 420, 0, 1220, 420, 520);
  halo.addColorStop(0, 'rgba(255,226,170,.8)'); halo.addColorStop(1, 'rgba(255,226,170,0)'); ctx.fillStyle = halo; ctx.fillRect(0, 0, 1600, 900);

  ctx.fillStyle = linear(0, 0, 1000, 0, 'rgba(120,35,0,.45)', 'rgba(120,35,0,0)'); ctx.fillRect(0, 0, 1000, 900);

  const artHeight = Math.min(up ? 760 : 480, (up ? 660 : 560) * art.height / art.width), artWidth = art.width * artHeight / art.height;
  ctx.save(); ctx.shadowColor = 'rgba(100,30,0,.4)'; ctx.shadowBlur = 50; ctx.shadowOffsetY = 26;
  ctx.drawImage(art, 1210 - artWidth / 2, 500 - artHeight / 2, artWidth, artHeight); ctx.restore();

  // One left column on a single margin, with room to breathe between the groups.
  const left = 96, column = 560;
  const token = await loadTokenLogo(card.tokenLogo);
  const circle = (image: HTMLImageElement | null, x: number, y: number, r: number) => {
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip(); ctx.fillStyle = '#fff3e4'; ctx.fillRect(x - r, y - r, r * 2, r * 2);
    if (image) ctx.drawImage(image, x - r, y - r, r * 2, r * 2); ctx.restore();
  };
  circle(logo, left + 32, 112, 32);
  ctx.strokeStyle = white; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(left + 32, 112, 33, 0, Math.PI * 2); ctx.stroke();
  text('Mopao Terminal', left + 82, 124, 34, white, 800);
  ctx.textAlign = 'right'; text('app.mopao.xyz', 1504, 124, 30, white, 700); ctx.textAlign = 'left';

  circle(token, left + 44, 262, 44);
  if (!token) { ctx.textAlign = 'center'; text(card.symbol.slice(0, 2).toUpperCase(), left + 44, 275, 36, '#2b1206', 900); ctx.textAlign = 'left'; }
  const symbol = '$' + card.symbol;
  text(symbol, left + 112, 262, fit(symbol, 60, 900, column - 112), white, 900);
  text(`${card.closed ? 'Closed' : 'Open'} on ${card.network}`, left + 114, 302, 25, soft, 600);

  const chainSrc = NETWORK_LOGOS[card.network];
  const chain = chainSrc ? await load(chainSrc).catch(() => null) : null;
  const mark = (x: number, y: number, r: number) => {
    if (!chain) return;
    ctx.save(); ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(chain, x - r, y - r, r * 2, r * 2); ctx.restore();
  };

  // The profit sits on a slanted band that runs in from the edge, so it belongs to the card.
  const amount = sign(card.pnl) + money(card.pnl);
  let size = 128;
  const italic = () => { ctx.font = `italic 900 ${size}px Inter, Arial, sans-serif`; };
  for (italic(); size > 56 && ctx.measureText(amount).width > 500; size -= 4, italic());
  italic();
  const end = left + (chain ? 124 : 0) + ctx.measureText(amount).width + 56;
  const band = (from: number, to: number, fill: string | CanvasGradient) => {
    ctx.beginPath(); ctx.moveTo(from === 0 ? 0 : from + 52, 366); ctx.lineTo(to + 52, 366); ctx.lineTo(to, 540); ctx.lineTo(from, 540); ctx.closePath(); ctx.fillStyle = fill; ctx.fill();
  };
  ctx.save(); ctx.shadowColor = 'rgba(70,15,0,.45)'; ctx.shadowBlur = 34; ctx.shadowOffsetY = 14;
  band(0, end, linear(0, 366, end, 540, up ? '#12e07f' : '#ff6b74', up ? '#7dffbd' : '#ff9aa0')); ctx.restore();
  band(end + 16, end + 40, up ? '#7dffbd' : '#ff9aa0');
  band(end + 56, end + 66, up ? 'rgba(125,255,189,.55)' : 'rgba(255,154,160,.55)');
  const dark = up ? '#04301b' : '#3d0409';
  mark(left + 48, 453, 48);
  italic(); ctx.fillStyle = dark; ctx.fillText(amount, left + (chain ? 124 : 0), 453 + size * 0.36);

  const percent = card.percent === null ? 'Unavailable' : sign(card.percent) + Math.abs(card.percent).toLocaleString('en-US', {maximumFractionDigits: Math.abs(card.percent) >= 1000 ? 0 : 2}) + '%';
  const rows: [string, string][] = [['PNL', percent], ['Bought', money(card.bought)], ['Sold', money(card.sold)], ...(card.closed ? [] : [['Holding', money(card.value)] as [string, string]])];
  rows.forEach(([label, value], i) => {
    const y = 626 + i * 62;
    text(label, left, y, 34, soft, 600);
    const unit = chain !== null && i > 0 && value.startsWith('$');
    if (unit) mark(left + 238, y - 13, 18);
    text(value, left + (unit ? 268 : 220), y, fit(value, 40, 800, 330), i ? white : up ? '#8dffc4' : '#ffc2c6', 800);
  });
  if (card.demo) text('DEMO DATA, preview only', left, 870, 22, white, 800);
  return canvas;
}

export async function exportPnlCard(card: PnlCard) {
  const canvas = await drawPnlCard(card);
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Image export failed.')), 'image/png'));
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `mopao-pnl-${card.symbol.replace(/[^a-z0-9]/gi, '') || 'token'}${card.demo ? '-demo' : ''}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

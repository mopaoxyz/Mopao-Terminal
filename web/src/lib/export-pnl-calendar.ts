/** Render actual calendar values over the local brand artwork; no wallet data leaves the browser. */
export async function exportPnlCalendar(month: Date, values: readonly (number | null)[], demo: boolean, network: string) {
  const artwork = new Image();
  artwork.src = '/mopao-calendar-world.png';
  await artwork.decode();
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 1440;
  canvas.height = 1200;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Image export is unavailable in this browser.');
  const base = ctx.createLinearGradient(0, 0, 1440, 900);
  base.addColorStop(0, '#c4dff5'); base.addColorStop(1, '#b3d3f1');
  ctx.fillStyle = base; ctx.fillRect(0, 0, 1440, 1200);
  // Contain the artwork horizontally and reserve a separate strip below every date.
  const scale = canvas.width / artwork.width;
  ctx.save(); ctx.beginPath(); ctx.rect(0, 870, 1440, 330); ctx.clip();
  ctx.drawImage(artwork, 0, canvas.height - artwork.height * scale, canvas.width, artwork.height * scale);
  const fade = ctx.createLinearGradient(0, 870, 0, 930);
  fade.addColorStop(0, '#b5d5f2'); fade.addColorStop(1, 'rgba(181,213,242,0)');
  ctx.fillStyle = fade; ctx.fillRect(0, 870, 1440, 60); ctx.restore();
  const text = (value: string, x: number, y: number, size: number, color = '#213e59', weight = 500) => {
    ctx.font = `${weight} ${size}px Arial, sans-serif`;
    ctx.fillStyle = color;
    ctx.fillText(value, x, y);
  };
  const money = (n: number) => `${n >= 0 ? '+' : '−'}$${Math.abs(n).toLocaleString('en-US', {maximumFractionDigits: 2, minimumFractionDigits: 2})}`;
  text('MOPAO TERMINAL', 66, 65, 18, '#506e88', 700);
  text('PnL Calendar', 66, 116, 36, '#17334e', 700);
  ctx.textAlign = 'right';
  text(month.toLocaleDateString('en-US', {month: 'long', year: 'numeric'}), 1374, 109, 25);
  ctx.textAlign = 'left';
  text('Realized PnL', 66, 171, 19, '#506e88');
  const total = values.reduce<number>((sum, value) => sum + (value || 0), 0);
  const hasData = values.some(value => value !== null);
  ctx.textAlign = 'right';
  text(hasData ? money(total) : '—', 1374, 175, 28, hasData ? (total >= 0 ? '#008c7c' : '#bf5368') : '#506e88', 700);
  ctx.textAlign = 'center';
  const gap = 12, width = (1308 - gap * 6) / 7, left = 66, top = 240, height = 88;
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].forEach((day, i) => text(day, left + i * (width + gap) + width / 2, 216, 17, '#506e88'));
  const offset = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;
  const count = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  for (let i = 0; i < count; i++) {
    const cell = i + offset, x = left + cell % 7 * (width + gap), y = top + Math.floor(cell / 7) * (height + gap);
    const value = values[i];
    ctx.beginPath(); ctx.roundRect(x, y, width, height, 10);
    ctx.fillStyle = value == null || value === 0 ? 'rgba(224,237,246,.66)' : value > 0 ? 'rgba(0,150,128,.13)' : 'rgba(199,73,104,.12)';
    ctx.fill(); ctx.strokeStyle = 'rgba(65,106,141,.18)'; ctx.lineWidth = 1; ctx.stroke();
    ctx.textAlign = 'left'; text(String(i + 1), x + 13, y + 23, 15, '#506e88');
    if (value != null) { ctx.textAlign = 'center'; text(money(value), x + width / 2, y + 59, 22, value === 0 ? '#506e88' : value > 0 ? '#008c7c' : '#bf5368', 700); }
  }
  ctx.textAlign = 'left';
  text(network, 66, 854, 17, '#385972', 600);
  ctx.fillStyle = 'rgba(226,239,249,.92)'; ctx.beginPath(); ctx.roundRect(52, 1116, 570, 46, 8); ctx.fill();
  text(demo ? 'DEMO DATA · Preview only' : hasData ? 'Realized trading performance' : 'No verified trade history for this month', 66, 1147, 16, '#213e59');
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(b => b ? resolve(b) : reject(new Error('Image export failed.')), 'image/png'));
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `mopao-pnl-${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}${demo ? '-demo' : ''}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

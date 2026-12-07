type Candle = { time: string; open: number; high: number; low: number; close: number; volume: number };

export function requestLanguage(question: string): "Indonesian" | "English" | null {
  const explicit = question.match(/(?:answer|respond|reply|jawab|balas|gunakan|pakai|dalam|in)\s+(?:in\s+|bahasa\s+)?(english|inggris|indonesian|indonesia)\b/i)?.[1];
  if (explicit) return /english|inggris/i.test(explicit) ? "English" : "Indonesian";
  if (/\b(analisis|risiko|beli|jual|gimana|bagaimana|tolong|apakah|apa|yang|saya|aku|gue|gua|coba|dong|koin|sekarang|kenapa|jelaskan|kasih|bagus|aman|nggak|ga|gak|buat)\b/i.test(question)) return "Indonesian";
  if (/\b(what|why|how|show|give|analyze|analyse|analysis|risk|buy|sell|should|please|explain|compare)\b/i.test(question)) return "English";
  return null;
}

type AssessmentPool = { name: string; priceUsd?: number | null; priceChange24hPct?: number | null; liquidityUsd: number | null; volume24hUsd: number | null; dataUpdatedAt?: string | null; dataStatus?: string; quoteReserveUsd?: number | null; lastTradeAt?: string };
/** A conditional pullback setup from an observed, subsequently reclaimed swing.
 * Ignore the last candle when confirming pivots because it can still be open. */
export function observedTradeSetup(evidence: ReturnType<typeof poolPriceEvidence>) {
  if (!evidence.available || evidence.recentCandles.length < 5) return null;
  const candles = evidence.recentCandles;
  for (let i = candles.length - 3; i >= 1; i--) {
    const pivot = candles[i];
    const lower = Math.min(pivot.open, pivot.close), upper = Math.max(pivot.open, pivot.close);
    if (!(pivot.low < candles[i - 1].low && pivot.low <= candles[i + 1].low && candles[i + 1].close > pivot.high)) continue;
    if (!(pivot.low < lower && upper > lower && evidence.latestClose > upper && evidence.observedHigh.price > upper)) continue;
    if (candles.slice(i + 1).some(c => c.low < pivot.low)) continue;
    return { entryLow: lower, entryHigh: upper, stopThreshold: pivot.low, targetReference: evidence.observedHigh.price, pivotAt: pivot.time };
  }
  return null;
}
export function formatPoolAssessment(pool: AssessmentPool, evidence: ReturnType<typeof poolPriceEvidence>, indonesian: boolean, question = "entry exit risk"): string {
  const usd = (n: number | null | undefined) => n == null || !Number.isFinite(n) ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumSignificantDigits: 4 }).format(n);
  const level = (n: number) => evidence.available && evidence.currency !== "USD" ? `${new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 }).format(n)} ${evidence.currency}` : usd(n);
  const pct = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(2)}%`;
  const now = Date.now();
  const priceTime = Date.parse(pool.dataUpdatedAt ?? "");
  const fresh = pool.dataStatus !== "saved_listing_snapshot" && Number.isFinite(priceTime) && now - priceTime >= 0 && now - priceTime <= 120000;
  const usable = evidence.available && evidence.candleCount >= 2;
  const recent = usable && ((now - Date.parse(evidence.to) >= 0 && now - Date.parse(evidence.to) <= 2 * 60 * 60 * 1000) || (evidence.currentThrough && now - Date.parse(evidence.currentThrough) <= 120000));
  const active = !pool.lastTradeAt || now - Date.parse(pool.lastTradeAt) < 30 * 60000;
  const thin = pool.liquidityUsd != null && pool.liquidityUsd < 50000;
  const wantsEntry = /entry|buy|beli|masuk|breakout|pullback/i.test(question);
  const wantsExit = /exit|sell|jual|invalidat|invalidasi|take.?profit|stop.?loss|\btp\b|\bsl\b/i.test(question);
  const parts = [`**${pool.name} · Robinhood Chain**`];
  if (!fresh) parts.push(indonesian ? "Pembacaan ini memakai snapshot tersimpan; harga terkini belum terkonfirmasi." : "This reading uses a saved snapshot; the current price is not confirmed.");
  if (usable) {
    const belowHigh = (evidence.latestClose / evidence.observedHigh.price - 1) * 100;
    const pullback = belowHigh <= -5;
    if (indonesian) {
      parts.push(`Harga ${evidence.returnPct >= 0 ? "menguat" : "melemah"} ${pct(evidence.returnPct)} dalam sampel ${evidence.candleCount} candle.${pullback ? ` Penutupan terakhir masih ${Math.abs(belowHigh).toFixed(2)}% di bawah puncak sampel${evidence.returnPct >= 0 ? "—kenaikan sebelumnya belum berarti momentum masih kuat" : "—pemulihan belum terkonfirmasi"}.` : " Arah sampel ini perlu dibedakan dari pergerakan 24 jam."}`);
      parts.push(`**Struktur harga**\nClose terakhir ${level(evidence.latestClose)}; rentang teramati ${level(evidence.observedLow.price)}–${level(evidence.observedHigh.price)}. Drawdown antarpenutupan ${pct(evidence.maxCloseDrawdownPct)}.${!recent ? " Candle terakhir sudah lama, sehingga level ini hanya referensi historis." : " Batas rentang ini merupakan referensi, belum terkonfirmasi sebagai support atau resistance."}`);
    } else {
      parts.push(`Price ${evidence.returnPct >= 0 ? "gained" : "fell"} ${pct(evidence.returnPct)} across the ${evidence.candleCount}-candle sample.${pullback ? ` The latest close sits ${Math.abs(belowHigh).toFixed(2)}% below the sample high${evidence.returnPct >= 0 ? ", so the earlier gain does not establish continuing momentum" : "; a recovery remains unconfirmed"}.` : " That sample direction is not necessarily the 24h move."}`);
      parts.push(`**Price structure**\nLatest close ${level(evidence.latestClose)}; observed range ${level(evidence.observedLow.price)}–${level(evidence.observedHigh.price)}. Close-to-close drawdown ${pct(evidence.maxCloseDrawdownPct)}.${!recent ? " The latest candle is old, so these levels are historical references only." : " The range boundaries are references, not confirmed support or resistance."}`);
    }
  } else {
    parts.push(indonesian ? "Riwayat candle belum memadai untuk menilai tren atau memberi level harga. Yang bisa dinilai dari snapshot ini adalah kedalaman dan aktivitas pool." : "Candle history is insufficient to assess the trend or establish price levels. The snapshot still provides context on pool depth and activity.");
  }
  parts.push(indonesian
    ? `**Likuiditas dan aktivitas**\nHarga snapshot ${usd(pool.priceUsd)} · likuiditas ${usd(pool.liquidityUsd)} · volume 24 jam ${usd(pool.volume24hUsd)}. ${thin ? "Pool pada snapshot ini relatif tipis: perubahan harga dapat menyulitkan eksekusi posisi. " : ""}Volume menunjukkan aktivitas transaksi, bukan arus beli bersih atau jaminan mudah keluar.`
    : `**Liquidity and activity**\nSnapshot price ${usd(pool.priceUsd)} · liquidity ${usd(pool.liquidityUsd)} · 24h volume ${usd(pool.volume24hUsd)}. ${thin ? "The snapshot shows a relatively shallow pool, where price movement can complicate execution. " : ""}Volume measures trading activity, not net buying or a guarantee of an easy exit.`);
  if (pool.quoteReserveUsd != null) parts.push(indonesian ? `Cadangan quote nyata pada curve: ${usd(pool.quoteReserveUsd)}. Ini dana quote pada curve, bukan nilai likuiditas AMM dua sisi.` : `Real quote reserve on the curve: ${usd(pool.quoteReserveUsd)}. This is curve quote funding, not two-sided AMM liquidity.`);
  if (pool.lastTradeAt) parts.push(indonesian ? `Transaksi terakhir tercatat ${new Date(pool.lastTradeAt).toISOString().replace("T", " ").slice(0,16)} UTC; harga yang tetap dapat berarti belum ada transaksi baru.` : `Last recorded trade: ${new Date(pool.lastTradeAt).toISOString().replace("T", " ").slice(0,16)} UTC; an unchanged price can mean no new trade.`);
  if (evidence.available && evidence.currency !== "USD") parts.push(indonesian ? `Candle dan level berikut memakai ${evidence.currency}, mata uang pasangan asli. Angka ini bukan harga USD.` : `Candles and levels below are in ${evidence.currency}, the original quote currency, not USD.`);
  if (wantsEntry || wantsExit) {
    const setup = fresh && recent && active ? observedTradeSetup(evidence) : null;
    if (setup) parts.push(indonesian
      ? `**TRADING PLAN**\n**ENTRY AREA:** ${level(setup.entryLow)}–${level(setup.entryHigh)} — area body candle swing yang sudah direclaim; skenario pullback, bukan beli langsung.\n**KONFIRMASI:** retest area bertahan lalu candle kembali ditutup di atas batas atas.\n**STOP LOSS:** pembatalan setup jika harga menembus ${level(setup.stopThreshold)}; harga eksekusi stop tidak dijamin.\n**TARGET:** ${level(setup.targetReference)} sebagai referensi puncak sampel, bukan target yang dijamin tercapai.\n**INVALIDASI:** swing low gagal bertahan atau likuiditas ditarik. Semua level ini bersyarat, bukan jaminan entry aman.`
      : `**TRADING PLAN**\n**ENTRY AREA:** ${level(setup.entryLow)}–${level(setup.entryHigh)} — the body of an observed reclaimed swing candle; a pullback scenario, not an immediate buy.\n**CONFIRMATION:** the retest holds, followed by a close back above the zone.\n**STOP LOSS:** the setup fails on a break below ${level(setup.stopThreshold)}; a stop execution price is not guaranteed.\n**TARGET:** ${level(setup.targetReference)} as the sample-high reference, not a guaranteed outcome.\n**INVALIDATION:** the swing low fails or liquidity is withdrawn. These are conditional levels, not a safe-entry guarantee.`);
    else parts.push(indonesian
      ? `**TRADING PLAN · WAIT**\n**ENTRY AREA:** belum terverifikasi${fresh && recent ? " — struktur retest yang memadai belum terbentuk" : " — butuh harga dan candle terbaru"}.\n**KONFIRMASI:** area reclaim teramati, retest bertahan, dan quote eksekusi sesuai ukuran posisi.\n**STOP LOSS:** belum dapat ditetapkan tanpa swing low yang mendukung setup.\n**TARGET:** belum terverifikasi; puncak historis bukan target otomatis.\n**INVALIDASI:** retest gagal atau likuiditas memburuk; untuk posisi terbuka, sertakan harga masuk dan ukuran posisi.`
      : `**TRADING PLAN · WAIT**\n**ENTRY AREA:** unverified${fresh && recent ? " — a suitable retest structure has not formed" : " — a fresh price and recent candles are needed"}.\n**CONFIRMATION:** an observed reclaim, a retest that holds, and a quote appropriate to position size.\n**STOP LOSS:** cannot be set without a swing low supporting the setup.\n**TARGET:** unverified; a historical high is not an automatic target.\n**INVALIDATION:** the retest fails or liquidity deteriorates; for an open position, provide entry price and position size.`);
  }
  parts.push(indonesian ? "Untuk nominal transaksi yang ingin dipakai, cek price impact dan minimum receive pada quote swap; volume saja tidak bisa menentukan slippage." : "For the intended trade amount, check price impact and minimum received on the swap quote; volume alone cannot establish slippage.");
  const date = (value: string) => new Date(value).toISOString().replace("T", " ").slice(0,16) + " UTC";
  const priceLabel = Number.isFinite(priceTime) ? date(pool.dataUpdatedAt!) : indonesian ? "waktu pembaruan harga belum terverifikasi" : "price update time unverified";
  parts.push(`Mopao Terminal · ${fresh ? (indonesian ? "snapshot terbaru" : "recent snapshot") : (indonesian ? "snapshot tersimpan" : "saved snapshot")} · ${priceLabel}.${usable ? `\n${indonesian ? "Sampel candle" : "Candle window"}: ${date(evidence.from)} – ${date(evidence.to)}; ${indonesian ? "bukan otomatis perubahan 24 jam" : "not necessarily a 24h return"}.` : ""}`);
  return parts.join("\n\n").replace(/\n(?=\*\*(?:ENTRY AREA|CONFIRMATION|KONFIRMASI|STOP LOSS|TARGET|INVALIDATION|INVALIDASI):)/g, "\n\n");
}

/** Compute price evidence before it reaches the language model. */
export function poolPriceEvidence(candles: Candle[], currency = "USD", meta?: { updatedAt: string; lastTradeAt?: string; intervalSeconds?: number }) {
  const valid = candles.filter((c) => [c.open, c.high, c.low, c.close].every((n) => Number.isFinite(n) && n > 0)
    && c.low <= Math.min(c.open, c.close) && c.high >= Math.max(c.open, c.close) && Number.isFinite(Date.parse(c.time)))
    .sort((a, b) => Date.parse(a.time) - Date.parse(b.time));
  if (!valid.length) return { available: false as const, reason: "No valid pool candles available." };
  const first = valid[0], last = valid[valid.length - 1];
  const low = valid.reduce((a, b) => b.low < a.low ? b : a);
  const high = valid.reduce((a, b) => b.high > a.high ? b : a);
  const lastTrade = Date.parse(meta?.lastTradeAt ?? "") / 1000;
  const currentThrough = meta?.intervalSeconds && Number.isFinite(lastTrade) && Math.floor(lastTrade / meta.intervalSeconds) * meta.intervalSeconds === Date.parse(last.time) / 1000 ? meta.updatedAt : undefined;
  let peak = first.close, maxDrawdownPct = 0;
  for (const c of valid) {
    peak = Math.max(peak, c.close);
    maxDrawdownPct = Math.min(maxDrawdownPct, (c.close / peak - 1) * 100);
  }
  return {
    available: true as const, currency, currentThrough, candleCount: valid.length, from: first.time, to: last.time,
    firstOpen: first.open, latestClose: last.close,
    returnPct: (last.close / first.open - 1) * 100, maxCloseDrawdownPct: maxDrawdownPct,
    observedLow: { price: low.low, at: low.time }, observedHigh: { price: high.high, at: high.time },
    recentCandles: valid.slice(-12),
    interpretation: "Observed extremes are reference levels, not validated support/resistance. Volume cannot determine swap price impact. Drawdown uses candle closes; return uses first open to last close. No token safety audit or execution quote is supplied.",
  };
}

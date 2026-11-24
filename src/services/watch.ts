/**
 * "Mopao Terminal noticed": an unattended watch loop. Every few minutes it scans the data
 * the dashboard already fetches for anomalies, and when one trips it asks the agent
 * to investigate and writes a short finding. Bounded by per-signal cooldowns and a
 * daily investigation cap so it cannot run away with credits.
 */
import { mkdirSync, readFileSync, writeFileSync, renameSync, existsSync, copyFileSync } from "../storage/files.js";
import { dirname } from "node:path";
import * as gecko from "./gecko.js";
import * as market from "./market.js";
import { explainMove } from "./explain.js";
import type { Explanation } from "./explain.js";
import { runAgent, type AgentMessage } from "../agent/agent.js";
import { config } from "../config.js";
import { automationPaused } from "./settings.js";
import { BRIEF_REFRESH_MINUTES } from "./brief.js";
import { recordUsage } from "./usage.js";
import { rememberRobinhoodPools } from "./robinhood-pool-archive.js";
import { intelligenceSchedule } from "./intelligence-schedule.js";

export type SignalKind = "robinhood_trending" | "robinhood_move" | "coin_move" | "volume_spike" | "liquidation_burst" | "dominance_break" | "sector_divergence" | "sentiment_shift";

export interface Signal {
  fingerprint: string;
  kind: SignalKind;
  title: string;
  detail: string;
  subject: { type: "robinhood_pool"; poolAddress: string; tokenAddress: string; symbol: string; name: string; imageUrl: string | null } | { type: "coin"; id: number; symbol: string; name: string } | { type: "sector"; name: string } | { type: "market" };
  severity: 1 | 2 | 3;
  metric: number;
  observedAt: string;
}

export interface Finding extends Signal {
  id: string;
  /** Poster-style headline, max ~8 words, written by the agent. */
  headline: string;
  /** One-line deck under the headline. */
  deck: string;
  summary: string;
  question: string;
  attribution: Explanation | null;
  calls: number;
  credits: number;
  investigatedAt: string;
}

interface State {
  findings: Finding[];
  cooldowns: Record<string, string>;
  lastScanAt: string | null;
  nextScanAt: string | null;
  investigationsToday: { day: string; count: number };
  lastFearGreed: number | null;
}

const FILE = process.env.WATCH_STATE_FILE ?? ".cache/watch.json";
const INTERVAL_MS = Number(process.env.WATCH_INTERVAL_MINUTES ?? 240) * 60_000;
const COOLDOWN_MS = Number(process.env.WATCH_COOLDOWN_HOURS ?? 6) * 3_600_000;
const MAX_PER_SCAN = Number(process.env.WATCH_MAX_PER_SCAN ?? 2);
const MAX_PER_DAY = Number(process.env.WATCH_MAX_PER_DAY ?? 3);
const MAX_FINDINGS = 40;

// Declared before load() runs at module init: load() uses it, and a TDZ error there
// used to be swallowed as "no state", booting every restart with zero findings.
const STABLE = /^(USDT|USDC|DAI|USDE|USD1|PYUSD|FDUSD|TUSD|USDS|USDG)$/i;
let state: State = load();
let timer: NodeJS.Timeout | null = null;
let scanning: Promise<Finding[]> | null = null;


function readState(path: string): State | null {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as State;
  } catch {
    return null;
  }
}

function load(): State {
  try {
    // Fall back to the last good copy if the main file is missing or half-written.
    const s = readState(FILE) ?? readState(FILE + ".bak");
    if (s && Array.isArray(s.findings)) {
      // Stablecoin findings predate the exclusion rule; drop them on load.
      const findings = s.findings
        .filter((f) => !(f.subject?.type === "coin" && STABLE.test(f.subject.symbol)))
        // Failed investigations were once saved as findings; purge them.
        .filter((f) => !(f.summary ?? "").startsWith("Investigation failed"))
        .slice(0, MAX_FINDINGS);
      return { ...s, findings };
    }
  } catch (err) {
    // A missing file returns null above and lands on fresh state quietly. Anything that
    // throws here is a bug and must be loud, or a restart silently wipes the findings.
    console.error("[watch] could not load saved state, starting fresh:", err instanceof Error ? err.message : err);
  }
  return { findings: [], cooldowns: {}, lastScanAt: null, nextScanAt: null, investigationsToday: { day: "", count: 0 }, lastFearGreed: null };
}

function save(): void {
  try {
    mkdirSync(dirname(FILE), { recursive: true });
    // Atomic: write a temp file, keep the previous version as .bak, then rename into place.
    const tmp = FILE + ".tmp";
    writeFileSync(tmp, JSON.stringify(state));
    if (existsSync(FILE)) copyFileSync(FILE, FILE + ".bak");
    renameSync(tmp, FILE);
  } catch (err) {
    console.warn("[watch] could not persist state:", err instanceof Error ? err.message : err);
  }
}

const fmtUsd = (n: number) => (n >= 1e9 ? `$${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `$${(n / 1e6).toFixed(0)}M` : `$${Math.round(n).toLocaleString("en-US")}`);
const fmtPct = (n: number, d = 1) => `${n >= 0 ? "+" : ""}${n.toFixed(d)}%`;

/** Pure: derive signals from a snapshot. Exported for tests. */
export function detect(input: {
  coins: market.CoinRow[];
  overview: Awaited<ReturnType<typeof market.overview>>;
  sectors: Awaited<ReturnType<typeof market.sectors>>;
  lastFearGreed: number | null;
}): Signal[] {
  const now = new Date().toISOString();
  const out: Signal[] = [];
  const { coins, overview, sectors } = input;
  const g = overview.global;

  for (const c of coins) {
    const cap = c.quote.market_cap ?? 0;
    const vol = c.quote.volume_24h ?? 0;
    const liquid = cap >= 500e6 && vol >= 50e6;
    if (!liquid) continue;
    // Stablecoins do not reprice; their volume swings are flow, not signal.
    if ((c.tags ?? []).some((t) => /stablecoin/i.test(t)) || STABLE.test(c.symbol)) continue;
    const p24 = c.quote.percent_change_24h ?? 0;
    const p1 = c.quote.percent_change_1h ?? 0;
    const subject = { type: "coin" as const, id: c.id, symbol: c.symbol, name: c.name };
    if (Math.abs(p24) >= 8) {
      out.push({ fingerprint: `coin:${c.id}:24h:${p24 > 0 ? "up" : "down"}`, kind: "coin_move", title: `${c.symbol} ${fmtPct(p24)} in 24h`, detail: `${c.name} moved ${fmtPct(p24)} over 24h on ${fmtUsd(vol)} volume, ${fmtUsd(cap)} market cap.`, subject, severity: Math.abs(p24) >= 15 ? 3 : 2, metric: p24, observedAt: now });
    } else if (Math.abs(p1) >= 4 && cap >= 1e9) {
      out.push({ fingerprint: `coin:${c.id}:1h:${p1 > 0 ? "up" : "down"}`, kind: "coin_move", title: `${c.symbol} ${fmtPct(p1)} in the last hour`, detail: `${c.name} moved ${fmtPct(p1)} in one hour, ${fmtUsd(cap)} market cap.`, subject, severity: 2, metric: p1, observedAt: now });
    }
    const vc = c.quote.volume_change_24h ?? 0;
    if (vc >= 150 && cap >= 500e6 && Math.abs(p24) < 8) {
      out.push({ fingerprint: `coin:${c.id}:volume`, kind: "volume_spike", title: `${c.symbol} volume ${fmtPct(vc, 0)} vs yesterday`, detail: `${c.name} is trading ${fmtUsd(vol)} in 24h, ${fmtPct(vc, 0)} versus the day before, with price only ${fmtPct(p24)}.`, subject, severity: 1, metric: vc, observedAt: now });
    }
  }

  const liq = overview.liquidations;
  if (liq) {
    if (liq.total_liquidations_1h >= 50e6) {
      const longShare = Math.round((liq.long_liquidations_1h / (liq.total_liquidations_1h || 1)) * 100);
      out.push({ fingerprint: `liq:1h`, kind: "liquidation_burst", title: `${fmtUsd(liq.total_liquidations_1h)} liquidated in one hour`, detail: `${longShare}% longs. A ${longShare >= 65 ? "long flush" : longShare <= 35 ? "short squeeze" : "two-sided wipeout"} is under way.`, subject: { type: "market" }, severity: liq.total_liquidations_1h >= 150e6 ? 3 : 2, metric: liq.total_liquidations_1h, observedAt: now });
    } else if (liq.total_liquidations_4h >= 150e6) {
      const longShare = Math.round((liq.long_liquidations_4h / (liq.total_liquidations_4h || 1)) * 100);
      out.push({ fingerprint: `liq:4h`, kind: "liquidation_burst", title: `${fmtUsd(liq.total_liquidations_4h)} liquidated in four hours`, detail: `${longShare}% longs over the last four hours.`, subject: { type: "market" }, severity: 2, metric: liq.total_liquidations_4h, observedAt: now });
    }
  }

  const domChg = g.btc_dominance_24h_percentage_change ?? 0;
  if (Math.abs(domChg) >= 0.6) {
    out.push({ fingerprint: `dom:${domChg > 0 ? "up" : "down"}`, kind: "dominance_break", title: `BTC dominance ${fmtPct(domChg, 2)} pts in 24h`, detail: `Dominance is ${g.btc_dominance.toFixed(2)}%. ${domChg > 0 ? "Capital is concentrating in Bitcoin." : "Capital is moving out of Bitcoin into alts."}`, subject: { type: "market" }, severity: Math.abs(domChg) >= 1.2 ? 3 : 2, metric: domChg, observedAt: now });
  }

  const mkt = g.total_market_cap_yesterday_percentage_change ?? 0;
  for (const s of sectors) {
    if ((s.market_cap ?? 0) < 5e9 || typeof s.market_cap_change !== "number") continue;
    const diff = s.market_cap_change - mkt;
    if (Math.abs(diff) >= 5) {
      out.push({ fingerprint: `sector:${s.name}:${diff > 0 ? "up" : "down"}`, kind: "sector_divergence", title: `${s.name} ${fmtPct(s.market_cap_change)} vs market ${fmtPct(mkt)}`, detail: `${s.name} (${fmtUsd(s.market_cap ?? 0)} cap) is diverging from the market by ${fmtPct(diff)} on the day.`, subject: { type: "sector", name: s.name }, severity: Math.abs(diff) >= 10 ? 3 : 2, metric: diff, observedAt: now });
    }
  }

  const fg = overview.fearGreed.value;
  const last = input.lastFearGreed;
  if (last !== null) {
    const crossed = (last < 75 && fg >= 75) || (last >= 75 && fg < 75) || (last > 25 && fg <= 25) || (last <= 25 && fg > 25);
    if (crossed || Math.abs(fg - last) >= 10) {
      out.push({ fingerprint: `fg:${fg >= 75 ? "greed" : fg <= 25 ? "fear" : "mid"}`, kind: "sentiment_shift", title: `Fear & Greed ${last} → ${fg} (${overview.fearGreed.value_classification})`, detail: crossed ? "The index crossed a regime line." : "A ten-point move in sentiment since the last check.", subject: { type: "market" }, severity: crossed ? 2 : 1, metric: fg - last, observedAt: now });
    }
  }

  return out.sort((a, b) => b.severity - a.severity || Math.abs(b.metric) - Math.abs(a.metric));
}

function questionFor(s: Signal): string {
  if (s.subject.type === "coin") return `Why is ${s.subject.symbol} moving today? It is ${s.title.replace(`${s.subject.symbol} `, "")}.`;
  if (s.subject.type === "sector") return `Why is the ${s.subject.name} sector diverging from the market today?`;
  if (s.kind === "liquidation_burst") return "What just got liquidated and what does it mean for the next few hours?";
  if (s.kind === "dominance_break") return "Why is BTC dominance breaking today and what does it mean for alts?";
  return "What changed in market sentiment today?";
}

async function investigate(s: Signal, apiKey?: string | null): Promise<Finding | null> {
  const started = Date.now();
  let calls = 0;
  let credits = 0;
  const attribution = s.subject.type === "coin" ? await explainMove(s.subject.id, s.kind === "coin_move" && s.title.includes("hour") ? "1h" : "24h").catch(() => null) : null;
  const prompt =
    `You are investigating an anomaly MOPAO detected automatically. Signal: ${s.title}. ${s.detail}` +
    (attribution ? ` Attribution already computed: ${attribution.read_text}` : "") +
    ` Respond in exactly this shape and nothing else:\nHeadline: <a punchy headline of at most 8 words, no ticker-only titles, like a good financial news headline>\nDeck: <one sentence of at most 22 words with the key number>\n\n<the finding in under 110 words: what happened, the most likely read (market beta, sector rotation, coin-specific, leverage), and one thing to watch. Numbers from tools only. No headings.>`;
  const messages: AgentMessage[] = [{ role: "user", content: prompt }];
  let raw = "";
  try {
    const r = await runAgent({ messages, maxIterations: 8, model: config.automationModel, apiKey, usageKind: "investigation", onEvent: (e) => { if (e.type === "api_call") { calls += 1; credits += e.record.creditCount; } } });
    raw = r.text.replace(/<followups>[\s\S]*$/i, "").trim();
  } catch (err) {
    // A failed run is not a finding. Saving it put "Investigation failed: 401" cards on Home
    // for days while the key was dead. Log it and let the scan decide what to do next.
    console.error(`[watch] investigation failed for ${s.title}:`, err instanceof Error ? err.message : err);
    return null;
  }
  let { headline, deck, body } = splitHeadline(raw, s.title);
  if (headline === s.title || !deck) {
    const r = await headlineFor(s.title, body, apiKey);
    if (r) ({ headline, deck } = r);
    else deck = deck || s.detail;
  }
  void started;
  return { ...s, id: crypto.randomUUID(), headline, deck, summary: body, question: questionFor(s), attribution, calls, credits, investigatedAt: new Date().toISOString() };
}

/** Parse "Headline: …\nDeck: …\n\nbody". Falls back to the signal title. Exported for tests. */
export function splitHeadline(raw: string, fallback: string): { headline: string; deck: string; body: string } {
  const h = raw.match(/^\s*\**Headline\**:\s*(.+?)\s*$/im);
  const d = raw.match(/^\s*\**Deck\**:\s*(.+?)\s*$/im);
  let body = raw;
  if (h) body = body.replace(h[0], "");
  if (d) body = body.replace(d[0], "");
  return { headline: (h?.[1] ?? fallback).replace(/^["“]|["”]$/g, "").trim(), deck: (d?.[1] ?? "").replace(/^["“]|["”]$/g, "").trim(), body: body.trim() };
}

/** Cheap, tool-free call that turns a finding into a headline and a deck. */
async function headlineFor(title: string, summary: string, apiKey?: string | null): Promise<{ headline: string; deck: string } | null> {
  try {
    const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey ?? process.env.OPENROUTER_API_KEY}` },
      body: JSON.stringify({ model: config.automationModel, max_tokens: 200, messages: [{ role: "user", content: `Write a headline (max 8 words, financial-news style, not just a ticker and a number) and a one-sentence deck (max 22 words, include the key number) for this finding titled "${title}":\n\n${summary}\n\nRespond exactly as two lines:\nHeadline: ...\nDeck: ...` }] }),
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) throw new Error(`OpenRouter API error ${response.status}`);
    const result = await response.json() as { choices?: Array<{ message?: { content?: string } }>; usage?: { prompt_tokens?: number; completion_tokens?: number } };
    recordUsage("headline", config.automationModel, { input: result.usage?.prompt_tokens ?? 0, output: result.usage?.completion_tokens ?? 0, cacheRead: 0, cacheWrite: 0 }, !apiKey);
    const text = result.choices?.[0]?.message?.content ?? "";
    const r = splitHeadline(text, title);
    if (r.headline === title || !r.deck) return null;
    return { headline: r.headline, deck: r.deck };
  } catch (err) {
    console.warn("[watch] headline call failed:", err instanceof Error ? err.message : err);
    return null;
  }
}

function needsHeadline(f: Finding): boolean {
  return !f.headline || f.headline === f.title || !f.deck;
}

/** Give findings without a real headline one. Runs at boot and after each scan. */
export async function ensureHeadlines(apiKey?: string | null): Promise<number> {
  const missing = state.findings.filter(needsHeadline);
  let n = 0;
  for (const f of missing) {
    const r = await headlineFor(f.title, f.summary, apiKey);
    if (r) {
      f.headline = r.headline;
      f.deck = r.deck;
      n += 1;
    } else if (!f.headline) {
      f.headline = f.title;
      f.deck = f.deck || f.detail;
    }
  }
  if (missing.length) save();
  return n;
}

export function scan(apiKey?: string | null): Promise<Finding[]> {
  if (scanning) return scanning;
  scanning = (async () => {
    const fresh: Finding[] = [];
    try {
      let pools: gecko.RobinhoodPool[] = [];
      try { pools = (await gecko.pools(1)).pools; }
      catch (error) { console.warn("[watch] Robinhood scan unavailable; continuing global scan:", error instanceof Error ? error.message : error); }
      // A pool surfaced by MOPAO signals is still part of the MOPAO market
      // discovery path. Retain eligible pools even if no one opened Explorer yet.
      rememberRobinhoodPools(pools);
      const seenTokens = new Set<string>();
      const signals: Signal[] = pools.flatMap((pool, index) => {
        const tokenAddress = pool.baseToken.address;
        const tokenKey = tokenAddress.toLowerCase();
        if (!tokenAddress || seenTokens.has(tokenKey) || (pool.liquidityUsd ?? 0) < 50_000 || (pool.volume24hUsd ?? 0) < 50_000
          || pool.priceChange24hPct == null || !(Date.now() - Date.parse(pool.dataUpdatedAt ?? "") <= 5 * 60000)) return [];
        seenTokens.add(tokenKey);
        const symbol = pool.baseToken.symbol || pool.name.split("/")[0]?.trim() || "Token";
        const name = pool.baseToken.name || symbol;
        const change = pool.priceChange24hPct ?? pool.priceChange6hPct ?? 0;
        const kind: SignalKind = Math.abs(change) >= 15 ? "robinhood_move" : "robinhood_trending";
        const severity = Math.abs(change) >= 30 ? 3 : Math.abs(change) >= 15 ? 2 : 1;
        const movement = pool.priceChange24hPct === null ? "24h price change unavailable" : `${fmtPct(change)} over 24h`;
        const liquidity = fmtUsd(pool.liquidityUsd ?? 0);
        const volume = fmtUsd(pool.volume24hUsd ?? 0);
        const title = kind === "robinhood_move" ? `${symbol} moves ${fmtPct(change)} on Robinhood` : `${symbol} trends on Robinhood Chain`;
        const detail = `${name} ranks #${index + 1} in Robinhood Chain trending pools. ${movement}; ${volume} 24h volume; ${liquidity} liquidity. Mopao Terminal market data.`;
        return [{ fingerprint: `robinhood:${tokenKey}:${kind}`, kind, title, detail, subject: { type: "robinhood_pool" as const, poolAddress: pool.address, tokenAddress, symbol, name, imageUrl: pool.baseToken.imageUrl }, severity: severity as 1 | 2 | 3, metric: change, observedAt: new Date().toISOString() }];
      }).slice(0, 5);
      const now = Date.now();
      const eligible = signals.filter((s) => {
        const last = state.cooldowns[s.fingerprint];
        return !last || now - Date.parse(last) > COOLDOWN_MS;
      });
      for (const s of eligible.slice(0, 5)) {
        state.cooldowns[s.fingerprint] = new Date().toISOString();
        const f: Finding = { ...s, id: crypto.randomUUID(), headline: s.title, deck: `${s.subject.type === "robinhood_pool" ? s.subject.symbol : "Token"} ${fmtPct(s.metric)} in 24h · ${fmtUsd(pools.find((pool) => pool.address === (s.subject.type === "robinhood_pool" ? s.subject.poolAddress : ""))?.volume24hUsd ?? 0)} volume · ${fmtUsd(pools.find((pool) => pool.address === (s.subject.type === "robinhood_pool" ? s.subject.poolAddress : ""))?.liquidityUsd ?? 0)} liquidity.`, summary: s.subject.type === "robinhood_pool" ? `${s.subject.name} ranks among Robinhood Chain's 6h trending pools. Mopao Terminal market data.` : s.detail, question: `Show the Robinhood Chain market details for ${s.subject.type === "robinhood_pool" ? s.subject.symbol : "this signal"}.`, attribution: null, calls: 0, credits: 0, investigatedAt: new Date().toISOString() };
        fresh.push(f);
        state.findings = [f, ...state.findings].slice(0, MAX_FINDINGS);
        save();
      }
      // Keep the global CoinMarketCap brief signals alongside Robinhood discovery.
      try {
        const [coinsRes, overview, sectors] = await Promise.all([market.coins(200), market.overview(), market.sectors()]);
        const globalSignals = detect({ coins: coinsRes.coins, overview, sectors, lastFearGreed: state.lastFearGreed });
        state.lastFearGreed = overview.fearGreed.value;
        const globalEligible = globalSignals.filter((signal) => {
          const last = state.cooldowns[signal.fingerprint];
          return !last || Date.now() - Date.parse(last) > COOLDOWN_MS;
        }).slice(0, 2);
        for (const signal of globalEligible) {
          state.cooldowns[signal.fingerprint] = new Date().toISOString();
          const finding = await investigate(signal);
          if (!finding) continue;
          fresh.push(finding);
          state.findings = [finding, ...state.findings].slice(0, MAX_FINDINGS);
          save();
        }
      } catch (err) {
        console.warn("[watch] global market scan failed:", err instanceof Error ? err.message : err);
      }
      // Prune old cooldowns.
      for (const [k, v] of Object.entries(state.cooldowns)) if (now - Date.parse(v) > 2 * COOLDOWN_MS) delete state.cooldowns[k];
    } catch (err) {
      console.error("[watch] scan failed:", err instanceof Error ? err.message : err);
    } finally {
      state.lastScanAt = new Date().toISOString();
      state.nextScanAt = new Date(Date.now() + INTERVAL_MS).toISOString();
      save();
      scanning = null;
    }
    return fresh;
  })();
  return scanning;
}

export function findings() {
  return {
    findings: state.findings,
    lastScanAt: state.lastScanAt,
    nextScanAt: intelligenceSchedule(Date.parse(state.lastScanAt ?? "") || 0, Date.now(), INTERVAL_MS / 60_000).nextAt,
    intervalMinutes: INTERVAL_MS / 60_000,
    briefIntervalMinutes: BRIEF_REFRESH_MINUTES,
    investigationsToday: state.investigationsToday.count,
    dailyCap: MAX_PER_DAY,
    scanning: scanning !== null,
    paused: automationPaused(),
    watching: { network: "Robinhood Chain", source: "Mopao Terminal market data · 6h trending pools" },
  };
}

export function startWatch(): void {
  if (timer) return;
  // Robinhood signals come directly from GeckoTerminal and do not need an AI key.
  setTimeout(() => { if (!automationPaused()) void scan(); }, 20_000).unref();
  timer = setInterval(() => { if (!automationPaused()) void scan(); }, INTERVAL_MS);
  timer.unref();
}

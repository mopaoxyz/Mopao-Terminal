import { relayRpc } from "./rpc-relay.js";
import type { DurableObjectState, DurableObjectNamespace, Fetcher, ExecutionContext } from "@cloudflare/workers-types";
import { timingSafeEqual } from "node:crypto";
import { useStateFiles } from "./storage/files.js";
import { SqliteFiles } from "./storage/sqlite-files.js";
import { z } from "zod";
import { setBackgroundHandler } from "./storage/background.js";

interface Env {
  MOPAO_BACKEND: DurableObjectNamespace;
  ASSETS: Fetcher;
  [key: string]: unknown;
}
function ownerRequest(request: Request, env: Env): boolean {
  const expected = Buffer.from(typeof env.MOPAO_ADMIN_TOKEN === "string" ? env.MOPAO_ADMIN_TOKEN : "");
  const supplied = Buffer.from(request.headers.get("x-admin-token") || "");
  return expected.length > 0 && expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
export class MopaoBackend {
  private ready: Promise<unknown>;
  private app!: typeof import("./app.js").app;
  private files: SqliteFiles;
  private scheduledRun?: Promise<void>;
  constructor(private ctx: DurableObjectState, private env: Env) {
    this.files = new SqliteFiles(ctx.storage.sql, (fn) => ctx.storage.transactionSync(fn));
    this.ready = ctx.blockConcurrencyWhile(async () => {
      for (const [key, value] of Object.entries(env)) if (typeof value === "string") process.env[key] = value;
      process.env.MOPAO_WORKERS = "1";
      z.config({ jitless: true });
      useStateFiles(this.files);
      setBackgroundHandler((task) => ctx.waitUntil(task));
      ctx.storage.transactionSync(() => {
        if (!this.files.exists(".cache/mopao-bootstrap-v1.json")) this.files.write(".cache/mopao-bootstrap-v1.json", JSON.stringify({ at: new Date().toISOString() }));
      });
      this.app = (await import("./app.js")).app;
      if (await ctx.storage.getAlarm() === null) await ctx.storage.setAlarm(Date.now() + 60000);
    });
  }
  async fetch(request: Request): Promise<Response> {
    await this.ready;
    const path = new URL(request.url).pathname;
    if (path === "/api/admin/market-check") {
      if (!ownerRequest(request, this.env)) return Response.json({ error: "admin_required" }, { status: 401 });
      return Response.json({ configured: false, message: "BSC market data provider is not configured yet." }, { status: 503 });
    }
    if (path === "/api/admin/analyst-check") {
      const expected = Buffer.from(typeof this.env.MOPAO_ADMIN_TOKEN === "string" ? this.env.MOPAO_ADMIN_TOKEN : "");
      const supplied = Buffer.from(request.headers.get("x-admin-token") || "");
      if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return Response.json({ error: "admin_required" }, { status: 401 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const steps: string[] = [];
      const body = await request.json().catch(() => ({})) as { case?: string };
      const checks = {
        global_market: "Summarize the current global crypto market using only live global market data. State clearly if data is unavailable.",
      };
      const question = checks[body.case as keyof typeof checks] ?? checks.global_market;
      try {
        const { runAgent } = await import("./agent/agent.js");
        const result = await runAgent({
          messages: [{ role: "user", content: question }],
          maxIterations: 5,
          onEvent: (event) => { if (event.type === "tool_call") steps.push(event.name); },
        });
        return Response.json({ ok: Boolean(result.text.trim()), question, steps, answer: result.text }, { headers: { "Cache-Control": "no-store" } });
      } catch (error) { return Response.json({ ok: false, steps, error: error instanceof Error ? error.message : "Analyst failed" }, { status: 502, headers: { "Cache-Control": "no-store" } }); }
    }
    if (path === "/api/admin/refund-holder-query") {
      const expected = Buffer.from(typeof this.env.MOPAO_ADMIN_TOKEN === "string" ? this.env.MOPAO_ADMIN_TOKEN : "");
      const supplied = Buffer.from(request.headers.get("x-admin-token") || "");
      if (!expected.length || supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return Response.json({ error: "admin_required" }, { status: 401 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      try {
        const body = await request.json() as { address?: unknown; reference?: unknown };
        if (typeof body.address !== "string" || !/^0x[a-f0-9]{40}$/i.test(body.address) || typeof body.reference !== "string" || !/^[a-z0-9_-]{1,80}$/i.test(body.reference)) throw new Error("Invalid refund");
        const address = body.address.toLowerCase(), date = new Date().toISOString().slice(0, 10);
        const marker = `.cache/admin-refunds/${date}-${address}-${body.reference}.json`;
        if (this.files.exists(marker)) return Response.json({ alreadyProcessed: true });
        const file = process.env.HOLDER_QUOTA_FILE || ".cache/holder-quotas.json";
        const raw = this.files.exists(file) ? JSON.parse(this.files.read(file)) : {};
        const ledger = raw.version === 2 ? raw : { version: 2, days: raw, requests: {} };
        const used = ledger.days[date]?.[address] ?? 0;
        const pending = Object.values(ledger.requests).find((receipt: any) => receipt.address === address && receipt.date === date && receipt.status === "pending") as any;
        if (pending) pending.status = "refunded";
        (ledger.days[date] ??= {})[address] = Math.max(0, used - 1);
        const result = { refunded: Math.min(1, used), usedAfter: ledger.days[date][address], date };
        this.ctx.storage.transactionSync(() => { this.files.write(file, JSON.stringify(ledger)); this.files.write(marker, JSON.stringify(result)); });
        return Response.json(result, { headers: { "Cache-Control": "no-store" } });
      } catch { return Response.json({ error: "refund_failed" }, { status: 400 }); }
    }
    if (path === "/api/admin/migrate-holder-quotas") {
      const expected = typeof this.env.MOPAO_ADMIN_TOKEN === "string" ? this.env.MOPAO_ADMIN_TOKEN : "";
      const supplied = request.headers.get("x-admin-token") || "";
      if (!expected || supplied.length !== expected.length || !timingSafeEqual(Buffer.from(supplied), Buffer.from(expected))) return Response.json({ error: "admin_required" }, { status: 401 });
      if (request.method !== "POST") return new Response(null, { status: 405 });
      const body = await request.text();
      if (body.length > 1024 * 1024) return Response.json({ error: "too_large" }, { status: 413 });
      try {
        const quotas = JSON.parse(body);
        if (!quotas || typeof quotas !== "object" || Array.isArray(quotas)) throw new Error("Invalid ledger");
        for (const [date, wallets] of Object.entries(quotas)) {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !wallets || typeof wallets !== "object" || Array.isArray(wallets)) throw new Error("Invalid date");
          for (const [wallet, count] of Object.entries(wallets)) if (!/^0x[a-f0-9]{40}$/.test(wallet) || !Number.isInteger(count) || Number(count) < 0 || Number(count) > 15) throw new Error("Invalid allowance");
        }
        const file = process.env.HOLDER_QUOTA_FILE || ".cache/holder-quotas.json";
        if (this.files.exists(file)) return Response.json({ error: "ledger_already_exists" }, { status: 409 });
        this.files.write(file, JSON.stringify(quotas));
        return Response.json({ imported: true });
      } catch { return Response.json({ error: "invalid_ledger" }, { status: 400 }); }
    }
    if (path === "/__scheduled") {
      await this.runSchedule();
      return Response.json({ completed: true });
    }
    const response = await this.app.fetch(request);
    if (response.ok && request.method === "POST" && ["/api/automation", "/api/robinhood/mopao-admin/runtime"].includes(path)) {
      this.files.write(".cache/cloudflare-watch-schedule.json", JSON.stringify({ last: 0 }));
      this.ctx.waitUntil(this.runSchedule());
    } else if (path === "/api/stream" || path === "/api/findings") this.ctx.waitUntil(this.runSchedule());
    const result=new Response(response.body as unknown as BodyInit,response as unknown as ResponseInit);result.headers.set("x-mopao-backend-build","portfolio-rpc-20261102");return result;
  }
  async alarm() {
    await this.ready;
    try { await this.runSchedule(); }
    finally { await this.ctx.storage.setAlarm(Date.now() + 5 * 60000); }
  }
  private runSchedule(): Promise<void> {
    if (this.scheduledRun) return this.scheduledRun;
    this.scheduledRun = this.runScheduleInner().finally(() => { this.scheduledRun = undefined; });
    return this.scheduledRun;
  }
  private async runScheduleInner() {
    const { automationPaused } = await import("./services/settings.js");
    if (automationPaused()) return;
    for (const [name, interval, run] of [
      ["watch", Number(process.env.WATCH_INTERVAL_MINUTES || 240), async () => (await import("./services/watch.js")).scan()],
      ["brief", Number(process.env.BRIEF_REFRESH_MINUTES || 720), async () => (await import("./services/brief.js")).refreshBrief()],
    ] as const) {
      const path = `.cache/cloudflare-${name}-schedule.json`;
      const last = this.files.exists(path) ? JSON.parse(this.files.read(path)).last : 0;
      if (name === "watch") {
        const { intelligenceSchedule } = await import("./services/intelligence-schedule.js");
        if (!intelligenceSchedule(last, Date.now(), interval).due) continue;
      } else if (Date.now() - last < interval * 60000) continue;
      try { await run(); this.files.write(path, JSON.stringify({ last: Date.now() })); }
      catch (error) { console.error(`[scheduled:${name}]`, error instanceof Error ? error.message : "Failed"); }
    }
  }
}
export default {
  async fetch(request: Request, env: Env) {
    const path = new URL(request.url).pathname;
    if (path === "/api/rpc/4663") return relayRpc(request as unknown as Request);
    // Market data and Trenches run on the separate data service (scripts/data-gateway.mjs). Only this Worker holds the token it requires.
    if ((path === "/api/markets" || path.startsWith("/api/markets/") || path === "/api/trenches" || path.startsWith("/api/trenches/")) && typeof env.DATA_ORIGIN === "string" && env.DATA_ORIGIN) {
      const incoming = new URL(request.url);
      const headers = new Headers(request.headers);
      headers.set("x-mopao-proxy", typeof env.MOPAO_PROXY_TOKEN === "string" ? env.MOPAO_PROXY_TOKEN : "");
      headers.delete("cookie");
      // Rate limits on the data service count by visitor; always overwritten so a caller cannot pick its own.
      headers.set("x-mopao-client", request.headers.get("cf-connecting-ip") || "unknown");
      try {
        const upstream = await fetch(new URL(incoming.pathname + incoming.search, env.DATA_ORIGIN).toString(), { method: request.method, headers, body: request.method === "GET" || request.method === "HEAD" ? undefined : request.body, redirect: "manual" } as RequestInit);
        const result = new Response(upstream.body as unknown as BodyInit, upstream as unknown as ResponseInit);
        result.headers.set("Cache-Control", "no-store");
        return result;
      } catch { return Response.json({ error: "Market data temporarily unavailable. Try again shortly." }, { status: 502, headers: { "Cache-Control": "no-store" } }); }
    }
    if (path.startsWith("/api/")) {
      const response = await env.MOPAO_BACKEND.get(env.MOPAO_BACKEND.idFromName("mopao-terminal-dev-v1")).fetch(request as never);
      const result=new Response(response.body as unknown as BodyInit,response as unknown as ResponseInit);result.headers.set("x-mopao-edge-build","portfolio-rpc-20261102");return result;
    }
    return env.ASSETS.fetch(request as never);
  },
  async scheduled(_event: unknown, env: Env, ctx: ExecutionContext) {
    ctx.waitUntil(env.MOPAO_BACKEND.get(env.MOPAO_BACKEND.idFromName("mopao-terminal-dev-v1")).fetch("https://internal/__scheduled"));
  },
};

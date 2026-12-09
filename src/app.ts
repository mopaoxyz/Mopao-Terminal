import {mopaoIdentityReply} from "./agent/mopao-identity.js";
/**
 * Web UI and JSON API for Mopao Terminal.
 *
 *   GET  /              chat UI
 *   POST /api/chat      { sessionId, message } -> Server-Sent Events of AgentEvent
 *                       optional header x-openrouter-key: caller-supplied key for this request only
 *   GET  /api/calls     recent CoinMarketCap calls (evidence of live data)
 *   GET  /api/health    liveness + config summary
 */
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { config } from "./config.js";
import { runAgent, describeError } from "./agent/agent.js";
import { api } from "./api/routes.js";
  import { serverHasOpenRouterKey } from "./services/keys.js";
import { recordVisitor } from "./services/admin-metrics.js";
import type { AgentMessage } from "./agent/agent.js";
 import { analystPaused } from "./services/settings.js";
import { holderApi, authorizeHolder, reserveHolderRequest, settleHolderRequest } from "./services/holder-access.js";
import { localAnalystPreviewEnabled } from "./services/local-preview.js";
import { isPortfolioQuestion, readWallets } from "./agent/portfolio-check.js";
import { publicAnalystEnabled } from "./services/public-analyst.js";
import { refusal, reserveUnit, resolveCaller, usageFor } from "./services/mopao-access.js";



const sessions = new Map<string, AgentMessage[]>();
const MAX_HISTORY_MESSAGES = 12;

export const app = new Hono();
app.use("/api/*", bodyLimit({ maxSize: 128 * 1024, onError: (c) => c.json({ error: "request_too_large" }, 413) }));

app.use("/api/*", async (c, next) => {
  recordVisitor(c.req.header("x-mopao-visitor"));
  await next();
});
app.route("/api", api);
app.route("/api/holder", holderApi);

const localAnalystPreview=localAnalystPreviewEnabled();
app.get('/api/analyst/access',c=>c.json({enabled:(localAnalystPreview||publicAnalystEnabled())&&serverHasOpenRouterKey()&&!analystPaused(),mode:localAnalystPreview?'local-preview':publicAnalystEnabled()?'public':'holder'}));
app.get('/api/analyst/limits',async c=>{
  c.header('Cache-Control','no-store');
  const caller=await resolveCaller(c.req.header('x-mopao-holder'),c.req.header('cf-connecting-ip')||'unknown');
  return c.json(await usageFor(caller));
});
app.post("/api/chat", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as {
    sessionId?: string;
    requestId?: string;
    message?: string;
    /** Optional transcript from the client, used to rebuild context if this server no longer has the session. */
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    /** Optional holdings from the asker's browser, for portfolio questions. Never stored. */
    portfolio?: Array<{ id: number; amount: number }>;
    wallets?: unknown;
  };
  const sessionId = typeof body.sessionId === "string" ? body.sessionId.trim().slice(0, 128) || crypto.randomUUID() : crypto.randomUUID();
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message) return c.json({ error: "message is required" }, 400);
  if (message.length > 8000) return c.json({ error: "message_too_long" }, 400);
  const identity=isPortfolioQuestion(message)?null:mopaoIdentityReply(message);
  if(identity)return streamSSE(c,async stream=>{await stream.writeSSE({event:'session',data:JSON.stringify({sessionId})});await stream.writeSSE({event:'text',data:JSON.stringify({type:'text',delta:identity})});await stream.writeSSE({event:'done',data:JSON.stringify({type:'done',text:identity,followups:[]})});});
  // Deliberately neutral: public visitors should not learn whether service
  // availability was changed by an admin control or by a provider issue.
  if (analystPaused()) return c.json({ error: "analyst_unavailable", message: "The Mopao Analyst service is unavailable right now. Please try again later." }, 503);
  if (!serverHasOpenRouterKey()) return c.json({ error: "no_key", message: "The Mopao Analyst service is unavailable right now. Please try again later." }, 503);
  const requestId=typeof body.requestId==='string'?body.requestId.slice(0,128):crypto.randomUUID();
  const origin=c.req.header('origin');
  if(localAnalystPreview&&origin&&!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))return c.json({message:'Local preview is available on localhost only.'},403);
  const open=!localAnalystPreview&&publicAnalystEnabled();
  if(open&&origin&&origin!==new URL(process.env.PUBLIC_APP_URL||'http://localhost:5173').origin)return c.json({message:'Mopao AI is only available inside Mopao Terminal.'},403);
  const caller=open?await resolveCaller(c.req.header('x-mopao-holder'),c.req.header('cf-connecting-ip')||'unknown'):null;
  const reserved:string[]=[];
  const gate=caller?async(kind:'scan'|'ask')=>{const r=await reserveUnit(caller,kind,requestId);if(r.ok){reserved.push(...r.ids);return {ok:true as const};}return {ok:false as const,message:r.reason==='capacity'?'Mopao AI is at capacity today. Try again tomorrow.':r.reason==='duplicate'?'This question was already sent.':refusal(kind,caller,/\b(apa|aku|saya|kamu|dong|gimana|beli|jual|tolong)\b/i.test(message))};}:undefined;
  const holder=open?{ok:true as const,address:caller!.key,reservationIds:reserved}:localAnalystPreview?await (async()=>{const reservation=await reserveHolderRequest('local-preview',20,requestId);return reservation.error?{ok:false as const,status:429 as const,message:'Preview allowance reached. Please try later.'}:{ok:true as const,address:'local-preview',reservationId:reservation.id!};})():await authorizeHolder(c.req.header('authorization'),requestId);
  if (!holder.ok) return c.json({ error: "holder_access", message: holder.message }, holder.status);

  const holderSessionId = `${holder.address.toLowerCase()}:${sessionId}`;
  let history = sessions.get(holderSessionId);
  if (!history && Array.isArray(body.history) && body.history.length) {
    history = body.history
      .filter((m) => m && (m.role === "user" || m.role === "assistant") && typeof m.text === "string" && m.text.trim())
      .slice(-MAX_HISTORY_MESSAGES)
      .map((m) => ({ role: m.role, content: m.text.slice(0, 4000) }));
  }
  history ??= [];
  const messages: AgentMessage[] = [...history, { role: "user", content: message }];

  return streamSSE(c, async (stream) => {
    let id = 0;
    let deliveryFailed = false;
    let success = false;
    const controller = new AbortController();
    stream.onAbort(() => controller.abort());
    // Writes are serialized through a promise chain so events keep their order and the
    // stream is not closed while the final "done" event is still in flight.
    let chain: Promise<void> = Promise.resolve();
    const send = (event: string, data: unknown): Promise<void> => {
      chain = chain.then(() => stream.writeSSE({ event, data: JSON.stringify(data), id: String(id++) })).catch(() => { deliveryFailed = true; });
      return chain;
    };
    await send("session", { sessionId });
    let errored = false;
    try {
      const result = await runAgent({
        messages,
        maxIterations:6,
        gate,
        usageKind:"analyst",
        signal: controller.signal,
        portfolio: Array.isArray(body.portfolio) ? body.portfolio.slice(0, 100) : undefined,
        wallets: readWallets(body.wallets),
        onEvent: (e) => {
          if (e.type === "error") errored = true;
          void send(e.type, e);
        },
      });
      sessions.set(holderSessionId, result.messages.slice(-MAX_HISTORY_MESSAGES));
      success = Boolean(result.text.trim()) && !errored;
      if (sessions.size > 1000) sessions.delete(sessions.keys().next().value!);
    } catch (err) {
      // runAgent already reported its own failure; only surface errors raised outside it.
      if (!errored) await send("error", { type: "error", message: describeError(err) });
    } finally {
      await chain;
      for (const id of "reservationIds" in holder ? holder.reservationIds : [holder.reservationId]) await settleHolderRequest(id, success && !deliveryFailed && !stream.aborted);
    }
  });
});

app.delete("/api/session/:id", (c) => {
  sessions.delete(c.req.param("id"));
  return c.json({ ok: true });
});


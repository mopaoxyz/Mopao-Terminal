/**
 * JSON API consumed by the React app. Thin handlers over services/market.ts.
 */
import { Hono, type Context } from "hono";
import { streamSSE } from "hono/streaming";
import * as market from "../services/market.js";
import * as gecko from "../services/gecko.js";
import { getRobinhoodPoolArchive, rememberRobinhoodPools } from "../services/robinhood-pool-archive.js";
import { recentCalls, CmcApiError } from "../cmc/http.js";
import { config } from "../config.js";
import { BRIEF_REFRESH_MINUTES, currentBrief, getBrief, refreshBrief } from "../services/brief.js";
import { usageSummary } from "../services/usage.js";
import { LIMITS, sharedQuestionsToday } from "../services/limits.js";
import { budgetFrozen, budgetSummary } from "../services/budget.js";
import { status } from "../services/status.js";
import { explainMove, type Window } from "../services/explain.js";
import { findings, scan } from "../services/watch.js";
import { stream } from "../services/stream.js";
import { getSettings, setAnalystPaused, setAutomationPaused } from "../services/settings.js";
import { createShare, readShare } from "../services/share.js";
import { keyStatus } from "../services/keys.js";
import { analystHealthSummary } from "../services/analyst-health.js";
import { ADMIN_HEADER, adminAllowed, adminToken } from "../services/admin.js";
import { bridgeConfiguration } from "../services/bridge-config.js";
import { BridgeError, bridgeQuote, bridgeStatus, bridgeTokens } from "../services/bridge-relay.js";
import { AccountScanError, scanSolanaTokenAccounts } from "../services/solana-accounts.js";

const OWNER_ONLY = { error: "admin_required", message: "Only the owner of this deployment can change that." };
import { analyzePortfolio, type Holding } from "../services/portfolio.js";
import { robinhoodNativeBalance, robinhoodTokenBalances } from "../services/wallet.js";
import { getRobinhoodSwapQuote, SwapServiceError, swapIsConfigured } from "../services/swap.js";
import { addMopaoListing, createMopaoAdminChallenge, getMopaoAdminAddress, getMopaoListings, mopaoAdminSessionAllowed, removeMopaoListing, verifyMopaoAdminSignature } from "../services/mopao-listings.js";
import { createMopaoListingApplication, decideMopaoListingApplication, getMopaoListingApplication, listMopaoListingApplications } from "../services/mopao-listing-applications.js";
import { verifyListingPayment } from "../services/listing-payments.js";
import { createStakingApplication, listStakingApplications, parseStakingApplication, setStakingApplicationStatus } from "../services/staking-applications.js";
import { adminMetrics, recordConfirmedSwap, rememberSwapQuote } from "../services/admin-metrics.js";
import { addIntelligencePromo, deactivateIntelligencePromo, listIntelligencePromos } from "../services/intelligence-promos.js";
import { subscribeRobinhoodPool } from "../services/robinhood-live.js";

export const api = new Hono();
api.get("/solana/token-accounts", async (c) => {
  try { return c.json({ accounts: await scanSolanaTokenAccounts(c.req.query("owner") ?? "") }); }
  catch (error) { return c.json({ error: error instanceof Error ? error.message : "Scan unavailable" }, (error instanceof AccountScanError ? error.status : 502) as 400); }
});
api.post("/bridge/quote", async (c) => {
  try {
    const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
    const field = (k: string) => typeof body[k] === "string" ? (body[k] as string).trim() : "";
    return c.json(await bridgeQuote({ from: field("from"), to: field("to"), fromToken: field("fromToken"), toToken: field("toToken"), amount: field("amount"), user: field("user"), recipient: field("recipient") }));
  } catch (error) {
    const status = error instanceof BridgeError ? error.status : 502;
    return c.json({ error: error instanceof Error ? error.message : "Quote unavailable" }, status as 400);
  }
});
api.get("/bridge/tokens", async (c) => {
  try { return c.json({ tokens: await bridgeTokens(c.req.query("chain") ?? "", c.req.query("q") ?? "") }); }
  catch (error) { return c.json({ error: error instanceof Error ? error.message : "Token search unavailable" }, (error instanceof BridgeError ? error.status : 502) as 400); }
});
api.get("/bridge/status/:requestId", async (c) => {
  try { return c.json(await bridgeStatus(c.req.param("requestId"))); }
  catch (error) { return c.json({ error: error instanceof Error ? error.message : "Status unavailable" }, (error instanceof BridgeError ? error.status : 502) as 400); }
});
api.get("/bridge/status", (c) => {
  try {
    const bridge = bridgeConfiguration();
    return c.json({ active: bridge.active, relayConfigured: bridge.relayConfigured, feeBps: bridge.feeBps, feePercent: bridge.feePercent, evmFeeRecipientConfigured: bridge.evmFeeRecipientConfigured, quoteReady: bridge.active });
  } catch {
    return c.json({ active: false, quoteReady: false, error: "Bridge configuration unavailable" }, 503);
  }
});

// Stock order lifecycle: explicit release gate and wallet signature authorization.
api.get("/stock-preview/limit/committed",async c=>{
 if(process.env.NODE_ENV==="production"&&process.env.STOCK_ENABLED!=="1")return c.notFound();
 try{return c.json(await (await import("../services/stock-limit.js")).limitCommitment(c.req.query('maker')??'',c.req.query('asset')??''));}catch(e){return c.json({message:e instanceof Error?e.message:'Open order balance unavailable'},422);}
});
api.get("/stock-preview/limit/orders", async c=>{
 if(process.env.NODE_ENV==="production"&&process.env.STOCK_ENABLED!=="1")return c.notFound();
 try{return c.json(await (await import("../services/stock-limit.js")).limitOrders(c.req.query('maker')??'',c.req.query('status')??'active',Number(c.req.query('page')??1)));}catch(e){return c.json({message:e instanceof Error?e.message:'Order query failed'},422);}
});
api.post("/stock-preview/limit/:action",async c=>{
 if(process.env.NODE_ENV==="production"&&process.env.STOCK_ENABLED!=="1")return c.notFound();
 const origin=c.req.header('Origin');
 if(origin&&origin!==process.env.PUBLIC_APP_URL&&!/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.18\.199):5174$/.test(origin))return c.json({message:'Cross-origin order request rejected'},403);
 try{const s=await import("../services/stock-limit.js");const body=await c.req.json();const action=c.req.param('action');
 if(action==='prepare')return c.json(await s.prepareLimit(body,body.providerData));
 if(action==='cancel')return c.json(await s.prepareCancel(body.maker,body.orderId,body.providerData));
 if(action==='submit')return c.json(await s.submitLimit(body.id,body.signature,body.direct===true));
 return c.notFound();}catch(e){return c.json({message:e instanceof Error?e.message:'Order request failed'},422);}
});

// Stock market endpoints use the production release gate.
api.post("/stock-preview/swap/validate",async c=>{
 if(process.env.NODE_ENV==="production"&&process.env.STOCK_ENABLED!=="1")return c.notFound();
 try{const body=await c.req.json();return c.json(await (await import("../services/stock-swap.js")).getStockSwapQuote(body.request,{route:body.route,built:body.built}));}catch(e){return c.json({message:e instanceof Error?e.message:'Stock quote validation failed'},422);}
});
api.get("/stock-preview/swap/quote", async (c) => {
  if (process.env.NODE_ENV === "production" && process.env.STOCK_ENABLED !== "1") return c.notFound();
  try {
    const { getStockSwapQuote } = await import("../services/stock-swap.js");
    return c.json(await getStockSwapQuote({ sellToken:c.req.query("sellToken"), buyToken:c.req.query("buyToken"), sellAmount:c.req.query("sellAmount"), taker:c.req.query("taker"), slippageBps:c.req.query("slippageBps") }));
  } catch (error) { return c.json({ message: error instanceof Error ? error.message : "Stock swap unavailable" }, 422); }
});
api.get("/stock-preview/history/:symbol", async (c) => {
  if (process.env.NODE_ENV === "production" && process.env.STOCK_ENABLED !== "1") return c.notFound();
  const symbol = c.req.param("symbol"); const interval = c.req.query("interval") ?? "15m";
  if (!["NVDA", "AAPL", "MSFT", "AMZN", "TSLA", "GOOGL", "META", "AMD", "NFLX", "COIN"].includes(symbol) || !["15m", "1h", "4h", "1d"].includes(interval)) return c.json({ message: "Invalid stock or interval" }, 400);
  try { return c.json(await (await import("../services/stocks-preview.js")).stockHistory(symbol, interval)); }
  catch (error) { return c.json({ message: error instanceof Error ? error.message : "Stock chart unavailable" }, 502); }
});
api.get("/stock-preview", async (c) => {
  if (process.env.NODE_ENV === "production" && process.env.STOCK_ENABLED !== "1") return c.notFound();
  try { return c.json(await (await import("../services/stocks-preview.js")).stockPreview()); }
  catch (error) { return c.json({ message: error instanceof Error ? error.message : "Stock data unavailable" }, 502); }
});

async function robinhoodPoolPage(c: Context, loadPage: (page: number) => Promise<gecko.PoolPage>) {
  const page = Number(c.req.query("page") ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 10) return c.json({ error: "invalid page", message: "page must be between 1 and 10" }, 400);
  try {
    const result = await loadPage(page);
    rememberRobinhoodPools(result.pools);
    return c.json(result);
  }
  catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const retryAfterMs = typeof error === "object" && error !== null && "retryAfterMs" in error ? Number(error.retryAfterMs) : undefined;
    if (status === 429 && retryAfterMs && Number.isFinite(retryAfterMs)) c.header("Retry-After", String(Math.ceil(retryAfterMs / 1_000)));
    return c.json({ error: "market_data_unavailable", message: error instanceof Error ? error.message : "Mopao Terminal market data request failed", ...(retryAfterMs ? { retryAfterMs } : {}) }, status === 429 ? 429 : 502);
  }
}

api.onError((err, c) => {
  if (err instanceof CmcApiError) {
    return c.json({ error: err.message, code: err.errorCode, endpoint: err.endpoint }, 502);
  }
  console.error(err);
  return c.json({ error: err instanceof Error ? err.message : String(err) }, 500);
});

api.get("/health", (c) => c.json({ ok: true, keyless: config.keyless }));
api.get("/calls", (c) => c.json(recentCalls(100)));

api.get("/wallet/robinhood/balance", async (c) => {
  try { return c.json(await robinhoodNativeBalance(c.req.query("address") ?? "")); }
  catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const statusCode = status === 400 ? 400 : status === 429 ? 429 : 502;
    return c.json({ error: error instanceof Error ? error.message : "Robinhood Chain balance is unavailable." }, statusCode);
  }
});

api.get("/wallet/robinhood/tokens", async (c) => {
  try { return c.json(await robinhoodTokenBalances(c.req.query("address") ?? "")); }
  catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const statusCode = status === 400 ? 400 : status === 429 ? 429 : 502;
    return c.json({ error: error instanceof Error ? error.message : "Robinhood Chain token balances are unavailable." }, statusCode);
  }
});

// 0x credentials stay on the API server; the browser receives only availability state.
api.get("/robinhood/swap/status", (c) => c.json({ configured: swapIsConfigured(), chainId: 4663 }));
api.post("/robinhood/swap/record", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { hash?: unknown; sellSymbol?: unknown; buySymbol?: unknown };
  if (typeof body.hash !== "string" || typeof body.sellSymbol !== "string" || typeof body.buySymbol !== "string") return c.json({ error: "invalid_swap_record", message: "Transaction hash and token symbols are required." }, 400);
  try { return c.json(await recordConfirmedSwap({ hash: body.hash, sellSymbol: body.sellSymbol, buySymbol: body.buySymbol })); }
  catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    return c.json({ error: "swap_record_failed", message: error instanceof Error ? error.message : "Could not record this swap." }, status === 400 || status === 404 || status === 422 ? status : 502);
  }
});
api.get("/robinhood/swap/quote", async (c) => {
  try {
    const quote = await getRobinhoodSwapQuote({
      sellToken: c.req.query("sellToken"),
      buyToken: c.req.query("buyToken"),
      sellAmount: c.req.query("sellAmount"),
      taker: c.req.query("taker"),
      slippageBps: c.req.query("slippageBps"),
    });
    rememberSwapQuote(quote, c.req.query("taker") ?? "");
    return c.json(quote);
  } catch (error) {
    if (error instanceof SwapServiceError) return c.json({ error: error.code, message: error.message }, error.status as 400);
    console.error("Unexpected Robinhood swap quote error", error);
    return c.json({ error: "swap_quote_failed", message: "Could not prepare a swap quote." }, 502);
  }
});

api.get("/market/overview", async (c) => c.json(await market.overview()));
api.get("/market/history", async (c) => c.json(await market.history(Number(c.req.query("days")) || 90)));
api.get("/market/movers", async (c) => c.json(await market.movers()));
api.get("/market/sectors", async (c) => c.json(await market.sectors()));

api.get("/coins", async (c) => c.json(await market.coins(Number(c.req.query("limit")) || 200)));
api.get("/coins/search", async (c) => {
  const q = (c.req.query("q") ?? "").trim();
  if (!q) return c.json([]);
  return c.json(await market.search(q));
});
api.get("/coins/quotes", async (c) => {
  const raw = c.req.query("ids") ?? "";
  const ids = raw.split(",").filter(Boolean).map(Number);
  if (!ids.length || ids.length > 100 || ids.some((id) => !Number.isInteger(id) || id <= 0)) {
    return c.json({ error: "invalid ids", message: "ids must contain between 1 and 100 positive integer CMC ids" }, 400);
  }
  return c.json(await market.coinsByIds(ids));
});
api.get("/coins/:id", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "invalid id" }, 400);
  return c.json(await market.coin(id));
});
api.get("/coins/:id/history", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id) || id <= 0) return c.json({ error: "invalid id" }, 400);
  const range = (c.req.query("range") ?? "30d") as market.Range;
  if (!["24h", "7d", "30d", "90d", "1y"].includes(range)) return c.json({ error: "invalid range" }, 400);
  return c.json(await market.coinHistory(id, range));
});

// Robinhood Chain pool market data for Mopao Terminal.
api.get("/robinhood/pools", async (c) => {
  return robinhoodPoolPage(c, gecko.pools);
});
api.get("/robinhood/new-pools", async (c) => {
  return robinhoodPoolPage(c, gecko.newPools);
});
api.get("/robinhood/pool-archive", (c) => c.json({ pools: getRobinhoodPoolArchive() }));
api.get("/robinhood/mopao-admin/status", (c) => c.json({ configured: Boolean(getMopaoAdminAddress()), adminAddress: getMopaoAdminAddress() || null }));
api.post("/robinhood/mopao-admin/challenge", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { address?: unknown };
  const address = typeof body.address === "string" && /^0x[a-fA-F0-9]{40}$/.test(body.address) ? body.address : "";
  if (!getMopaoAdminAddress()) return c.json({ error: "admin_not_configured", message: "MOPAO admin wallet is not configured on the API server." }, 503);
  const message = createMopaoAdminChallenge(address);
  return message ? c.json({ message, expiresInSeconds: 300 }) : c.json({ error: "admin_wallet_required", message: "Connect the configured MOPAO admin wallet to continue." }, 403);
});
api.post("/robinhood/mopao-admin/verify", async (c) => {
  const body = await c.req.json().catch(() => ({})) as { address?: unknown; message?: unknown; signature?: unknown };
  if (typeof body.address !== "string" || typeof body.message !== "string" || typeof body.signature !== "string") return c.json({ error: "invalid_signature", message: "A wallet address, challenge message, and signature are required." }, 400);
  const token = await verifyMopaoAdminSignature(body.address, body.message, body.signature);
  return token ? c.json({ token, expiresInSeconds: 8 * 60 * 60 }) : c.json({ error: "invalid_signature", message: "The admin signature is invalid or expired. Request a new challenge." }, 401);
});
api.get("/robinhood/mopao-admin/session", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  return c.json({ authenticated: mopaoAdminSessionAllowed(token) });
});
api.get("/robinhood/mopao-listings", (c) => c.json({ listings: getMopaoListings() }));
api.get("/mopao-listing/payment-info", (c) => c.json({
  configured: Boolean(config.mopaoListingPaymentAddress && config.mopaoUsdgAddress),
  chainId: 4663,
  network: "Robinhood Chain",
  amount: "30",
  token: "USDG",
  tokenAddress: config.mopaoUsdgAddress || null,
  paymentAddress: config.mopaoListingPaymentAddress || null,
}));
api.post("/mopao-listing/applications", async (c) => {
  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const stringField = (key: string, max: number) => typeof body[key] === "string" ? body[key]!.trim().slice(0, max) : "";
  const projectName = stringField("projectName", 64);
  const ticker = stringField("ticker", 16).toUpperCase();
  const contractAddress = stringField("contractAddress", 42);
  const network = stringField("network", 32).toLowerCase();
  const geckoTerminalUrl = stringField("geckoTerminalUrl", 500);
  const website = stringField("website", 300);
  const xUrl = stringField("xUrl", 300);
  const telegramUrl = stringField("telegramUrl", 300);
  const description = stringField("description", 1000);
  const transactionHash = stringField("transactionHash", 66);
  if (!projectName || !/^[A-Z0-9._-]{1,16}$/.test(ticker) || !/^0x[a-fA-F0-9]{40}$/.test(contractAddress)
    || network !== "robinhood" || !description || description.length < 20 || !/^0x[a-fA-F0-9]{64}$/.test(transactionHash)) {
    return c.json({ error: "invalid_application", message: "Complete the required project, Robinhood Chain, description, and transaction fields." }, 400);
  }
  const checkUrl = (value: string, hosts: string[] | null, label: string) => {
    if (!value) return "";
    try {
      const url = new URL(value);
      if (url.protocol !== "https:" || url.username || url.password || (hosts && !hosts.includes(url.hostname.toLowerCase()))) throw new Error();
      return url.toString();
    } catch { throw Object.assign(new Error(`Enter a valid HTTPS ${label} URL.`), { status: 400 }); }
  };
  let poolUrl: URL;
  try { poolUrl = new URL(geckoTerminalUrl); } catch { return c.json({ error: "invalid_pool_url", message: "Enter a valid Robinhood Chain pool URL." }, 400); }
  if (poolUrl.protocol !== "https:" || !["geckoterminal.com", "www.geckoterminal.com"].includes(poolUrl.hostname.toLowerCase())
    || !/^\/robinhood\/pools\/[^/]+\/?$/.test(poolUrl.pathname)) {
    return c.json({ error: "invalid_pool_url", message: "Use a Robinhood Chain pool URL." }, 400);
  }
  let safeWebsite: string; let safeX: string; let safeTelegram: string;
  try {
    safeWebsite = checkUrl(website, null, "website");
    safeX = checkUrl(xUrl, ["x.com", "www.x.com", "twitter.com", "www.twitter.com"], "X");
    safeTelegram = checkUrl(telegramUrl, ["t.me", "www.t.me", "telegram.me", "www.telegram.me"], "Telegram");
  } catch (error) { return c.json({ error: "invalid_project_link", message: error instanceof Error ? error.message : "Invalid project link." }, 400); }

  try {
    const payment = await verifyListingPayment(transactionHash);
    const application = createMopaoListingApplication({
      projectName, ticker, contractAddress, network: "robinhood", geckoTerminalUrl: poolUrl.toString(),
      website: safeWebsite, xUrl: safeX, telegramUrl: safeTelegram, description, payment,
    });
    return c.json({ application }, 201);
  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 500;
    const statusCode = ([400, 409, 422, 425, 429, 503].includes(status) ? status : 500) as 400 | 409 | 422 | 425 | 429 | 500 | 503;
    return c.json({ error: "application_not_submitted", message: error instanceof Error ? error.message : "Could not verify and submit this application." }, statusCode);
  }
});
api.get("/mopao-listing/applications/:id", (c) => {
  const id = c.req.param("id");
  if (!/^[a-f0-9]{32}$/.test(id)) return c.json({ error: "application_not_found" }, 404);
  const application = getMopaoListingApplication(id);
  return application ? c.json({ application }) : c.json({ error: "application_not_found" }, 404);
});
api.get("/robinhood/mopao-admin/applications", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet before reviewing applications." }, 401);
  return c.json({ applications: listMopaoListingApplications() });
});
// Partner staking pool applications: anyone can send one, only the admin wallet can read them.
api.post("/staking-listing/applications", async (c) => {
  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  try {
    const { id } = createStakingApplication(parseStakingApplication(body), c.req.header("cf-connecting-ip") || "unknown");
    return c.json({ id }, 201);
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (status === 400 || status === 409 || status === 429) return c.json({ error: "application_not_sent", message: (error as Error).message }, status);
    return c.json({ error: "application_not_sent", message: "Could not send your application. Try again." }, 500);
  }
});
api.get("/robinhood/mopao-admin/staking-applications", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the admin wallet first." }, 401);
  c.header("Cache-Control", "no-store");
  return c.json({ applications: listStakingApplications() });
});
api.post("/robinhood/mopao-admin/staking-applications/:id", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the admin wallet first." }, 401);
  const body = await c.req.json().catch(() => ({})) as { status?: unknown };
  if (body.status !== "approved" && body.status !== "rejected") return c.json({ error: "invalid_status" }, 400);
  const application = setStakingApplicationStatus(c.req.param("id"), body.status);
  return application ? c.json({ application }) : c.json({ error: "application_not_found" }, 404);
});
api.get("/robinhood/mopao-admin/metrics", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet to view community statistics." }, 401);
  return c.json(adminMetrics());
});
api.get("/robinhood/mopao-admin/analyst-health", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet to view Analyst health." }, 401);
  return c.json(analystHealthSummary());
});
api.get("/robinhood/mopao-admin/intelligence-refresh", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token) && !adminAllowed(c.req.header(ADMIN_HEADER))) return c.json({ error: "admin_required" }, 401);
  return c.json(findings());
});
api.post("/robinhood/mopao-admin/intelligence-refresh", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token) && !adminAllowed(c.req.header(ADMIN_HEADER))) return c.json({ error: "admin_required" }, 401);
  const { background } = await import("../storage/background.js");
  if (!findings().scanning) background(scan());
  return c.json(findings(), 202);
});
api.get("/robinhood/mopao-admin/runtime", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token) && !adminAllowed(c.req.header(ADMIN_HEADER))) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet to manage runtime controls." }, 401);
  return c.json(getSettings());
});
api.post("/robinhood/mopao-admin/runtime", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token) && !adminAllowed(c.req.header(ADMIN_HEADER))) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet to manage runtime controls." }, 401);
  const body = await c.req.json().catch(() => ({})) as { analystPaused?: unknown; automationPaused?: unknown };
  let current = getSettings();
  if (typeof body.analystPaused === "boolean") current = setAnalystPaused(body.analystPaused);
  if (typeof body.automationPaused === "boolean") current = setAutomationPaused(body.automationPaused);
  return c.json(current);
});
api.get("/robinhood/mopao-admin/intelligence-promos", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required" }, 401);
  return c.json({ promos: listIntelligencePromos() });
});
api.post("/robinhood/mopao-admin/intelligence-promos", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet before adding a feed placement." }, 401);
  const body = await c.req.json().catch(() => ({})) as Record<string, unknown>;
  const geckoTerminalUrl = typeof body.geckoTerminalUrl === "string" ? body.geckoTerminalUrl.trim() : "";
  const title = typeof body.title === "string" ? body.title.trim() : "";
  const description = typeof body.description === "string" ? body.description.trim() : "";
  const amountUsdg = typeof body.amountUsdg === "string" ? body.amountUsdg.trim() : "";
  const paymentReference = typeof body.paymentReference === "string" ? body.paymentReference.trim() : "";
  const startsAt = typeof body.startsAt === "string" ? body.startsAt : "";
  const endsAt = typeof body.endsAt === "string" ? body.endsAt : "";
  if (!title || title.length > 90 || !description || description.length > 280) return c.json({ error: "invalid_content", message: "Enter a title (up to 90 characters) and description (up to 280 characters)." }, 400);
  if (!/^\d{1,8}(?:\.\d{1,2})?$/.test(amountUsdg) || Number(amountUsdg) <= 0 || !paymentReference || paymentReference.length > 200) return c.json({ error: "payment_record_required", message: "Enter the paid USDG amount and a payment reference." }, 400);
  const start = Date.parse(startsAt); const end = Date.parse(endsAt);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || end - start > 90 * 86_400_000) return c.json({ error: "invalid_schedule", message: "Choose a valid period of up to 90 days." }, 400);
  let poolUrl: URL;
  try { poolUrl = new URL(geckoTerminalUrl); } catch { return c.json({ error: "invalid_pool_url", message: "Paste a valid Robinhood Chain pool link." }, 400); }
  const segments = poolUrl.pathname.split("/").filter(Boolean);
  if (poolUrl.protocol !== "https:" || !["geckoterminal.com", "www.geckoterminal.com"].includes(poolUrl.hostname.toLowerCase()) || segments.length !== 3 || segments[0] !== "robinhood" || segments[1] !== "pools") return c.json({ error: "invalid_pool_url", message: "Use a Robinhood Chain pool link." }, 400);
  try {
    const poolAddress = decodeURIComponent(segments[2]);
    const pool = await gecko.pool(poolAddress);
    if (!pool || pool.address.toLowerCase() !== poolAddress.toLowerCase()) return c.json({ error: "pool_not_found", message: "Could not find that pool on Robinhood Chain." }, 422);
    let tokenInfo: Awaited<ReturnType<typeof gecko.tokenInfo>> = null;
    try { tokenInfo = await gecko.tokenInfo(pool.baseToken.address); } catch { /* pool metadata can still provide name, ticker and logo */ }
    const projectName = tokenInfo?.name || pool.baseToken.name;
    const symbol = tokenInfo?.symbol || pool.baseToken.symbol;
    if (!projectName || !symbol || !/^0x[a-fA-F0-9]{40}$/.test(pool.baseToken.address)) return c.json({ error: "missing_pool_metadata", message: "This pool is missing token name, ticker, or contract metadata." }, 422);
    const promo = addIntelligencePromo({ geckoTerminalUrl, tokenAddress: pool.baseToken.address.toLowerCase(), projectName, symbol, website: tokenInfo?.websites[0] || null, imageUrl: tokenInfo?.imageUrl || pool.baseToken.imageUrl || null, title, description, amountUsdg, paymentReference, startsAt: new Date(start).toISOString(), endsAt: new Date(end).toISOString() });
    return c.json({ promo }, 201);
  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const statusCode = ([404, 422, 429, 502].includes(status) ? status : 502) as 404 | 422 | 429 | 502;
    return c.json({ error: "pool_lookup_failed", message: error instanceof Error ? error.message : "Could not load the pool details." }, statusCode);
  }
});
api.delete("/robinhood/mopao-admin/intelligence-promos/:id", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required" }, 401);
  return deactivateIntelligencePromo(c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "placement_not_found" }, 404);
});
api.post("/robinhood/mopao-admin/applications/:id/approve", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet before reviewing applications." }, 401);
  const application = getMopaoListingApplication(c.req.param("id"));
  if (!application || application.status !== "in_review") return c.json({ error: "application_not_reviewable", message: "This application is missing or has already been decided." }, 409);
  const poolPath = new URL(application.geckoTerminalUrl).pathname.split("/").filter(Boolean)[2];
  try {
    const pool = await gecko.pool(decodeURIComponent(poolPath));
    if (!pool || pool.baseToken.address.toLowerCase() !== application.contractAddress.toLowerCase()) return c.json({ error: "pool_mismatch", message: "The submitted pool does not match this application’s contract address." }, 422);
    if (pool.baseToken.isTokenizedStock || pool.quoteToken.isTokenizedStock) return c.json({ error: "unsupported_asset", message: "Tokenized stock markets cannot receive an MOPAO Listed badge." }, 422);
    const listing = addMopaoListing({
      name: application.projectName, symbol: application.ticker, tokenAddress: application.contractAddress,
      poolAddress: pool.address, geckoTerminalUrl: application.geckoTerminalUrl, pool,
      website: application.website || null, xUrl: application.xUrl || null,
      telegramUrl: application.telegramUrl || null, description: application.description, applicationId: application.id,
    });
    const updated = decideMopaoListingApplication(application.id, "approved");
    if (!updated) return c.json({ error: "application_not_reviewable", message: "The application state changed before it could be approved." }, 409);
    return c.json({ application: updated, listing });
  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const statusCode = ([409, 422, 429, 502].includes(status) ? status : 502) as 409 | 422 | 429 | 502;
    return c.json({ error: "application_approval_failed", message: error instanceof Error ? error.message : "Could not approve this application." }, statusCode);
  }
});
api.post("/robinhood/mopao-admin/applications/:id/reject", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet before reviewing applications." }, 401);
  const body = await c.req.json().catch(() => ({})) as { reason?: unknown };
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 500) : "";
  if (reason.length < 5) return c.json({ error: "rejection_reason_required", message: "Add a short reason before rejecting this application." }, 400);
  const application = decideMopaoListingApplication(c.req.param("id"), "rejected", reason);
  return application ? c.json({ application }) : c.json({ error: "application_not_reviewable", message: "This application is missing or has already been decided." }, 409);
});
api.post("/robinhood/mopao-listings", async (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet before managing listings." }, 401);
  const body = await c.req.json().catch(() => ({})) as { name?: unknown; symbol?: unknown; tokenAddress?: unknown; geckoTerminalUrl?: unknown };
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const symbol = typeof body.symbol === "string" ? body.symbol.trim().toUpperCase() : "";
  const tokenAddress = typeof body.tokenAddress === "string" ? body.tokenAddress.trim() : "";
  const geckoTerminalUrl = typeof body.geckoTerminalUrl === "string" ? body.geckoTerminalUrl.trim() : "";
  if (!name || name.length > 64 || !/^[A-Z0-9._-]{1,16}$/.test(symbol) || !/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)) {
    return c.json({ error: "invalid_listing", message: "Enter a token name (1–64 characters), ticker (up to 16 letters/numbers), and valid EVM contract address." }, 400);
  }
  let sourceUrl: URL;
  try { sourceUrl = new URL(geckoTerminalUrl); } catch { return c.json({ error: "invalid_pool_url", message: "Enter a valid Robinhood Chain pool link." }, 400); }
  const host = sourceUrl.hostname.toLowerCase();
  const segments = sourceUrl.pathname.split("/").filter(Boolean);
  if (sourceUrl.protocol !== "https:" || !["geckoterminal.com", "www.geckoterminal.com"].includes(host)
    || segments.length !== 3 || segments[0] !== "robinhood" || segments[1] !== "pools") {
    return c.json({ error: "invalid_pool_url", message: "Use a Robinhood Chain pool link." }, 400);
  }
  const poolAddress = decodeURIComponent(segments[2]);
  try {
    const pool = await gecko.pool(poolAddress);
    if (!pool || pool.address.toLowerCase() !== poolAddress.toLowerCase()) return c.json({ error: "pool_not_found", message: "MOPAO could not verify that Robinhood Chain pool." }, 422);
    if (pool.baseToken.address.toLowerCase() !== tokenAddress.toLowerCase()) return c.json({ error: "token_pool_mismatch", message: "The contract address must match the base token in the supplied Robinhood Chain pool." }, 422);
    if (pool.baseToken.isTokenizedStock || pool.quoteToken.isTokenizedStock) return c.json({ error: "unsupported_asset", message: "Tokenized stock markets cannot be added to the Robinhood crypto listings." }, 422);
    try {
      const listing = addMopaoListing({ name, symbol, tokenAddress, poolAddress: pool.address, geckoTerminalUrl: sourceUrl.toString(), pool });
      return c.json({ listing }, 201);
    } catch (error) {
      const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 500;
      return c.json({ error: "listing_not_saved", message: error instanceof Error ? error.message : "Could not save this listing." }, status === 409 ? 409 : 500);
    }
  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const retryAfterMs = typeof error === "object" && error !== null && "retryAfterMs" in error ? Number(error.retryAfterMs) : undefined;
    return c.json({ error: status === 429 ? "market_data_rate_limited" : "market_data_unavailable", message: error instanceof Error ? error.message : "MOPAO could not verify the pool." , ...(retryAfterMs ? { retryAfterMs } : {}) }, status === 429 ? 429 : 502);
  }
});
api.delete("/robinhood/mopao-listings/:tokenAddress", (c) => {
  const token = c.req.header("authorization")?.replace(/^Bearer\s+/i, "");
  if (!mopaoAdminSessionAllowed(token)) return c.json({ error: "admin_required", message: "Sign in with the MOPAO admin wallet before managing listings." }, 401);
  const tokenAddress = c.req.param("tokenAddress");
  if (!/^0x[a-fA-F0-9]{40}$/.test(tokenAddress)) return c.json({ error: "invalid_address" }, 400);
  return removeMopaoListing(tokenAddress) ? c.json({ ok: true }) : c.json({ error: "listing_not_found" }, 404);
});
api.get("/robinhood/tokens/:address/info", async (c) => {
  try {
    const result = await gecko.tokenInfo(c.req.param("address"));
    return c.json(result);
  } catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const retryAfterMs = typeof error === "object" && error !== null && "retryAfterMs" in error ? Number(error.retryAfterMs) : undefined;
    if (status === 429 && retryAfterMs && Number.isFinite(retryAfterMs)) c.header("Retry-After", String(Math.ceil(retryAfterMs / 1_000)));
    return c.json({ error: status === 400 ? "invalid_token_address" : "market_data_unavailable", message: error instanceof Error ? error.message : "MOPAO token metadata request failed", ...(retryAfterMs ? { retryAfterMs } : {}) }, status === 429 ? 429 : status === 400 ? 400 : 502);
  }
});
api.get("/robinhood/pools/:address/history", async (c) => {
  const range = (c.req.query("range") ?? "30d") as gecko.PoolRange;
  if (!["1m", "5m", "15m", "1h", "4h", "24h", "7d", "30d", "90d", "1y"].includes(range)) return c.json({ error: "invalid range" }, 400);
  try { return c.json(await gecko.history(c.req.param("address"), range)); }
  catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const retryAfterMs = typeof error === "object" && error !== null && "retryAfterMs" in error ? Number(error.retryAfterMs) : undefined;
    if (status === 429 && retryAfterMs && Number.isFinite(retryAfterMs)) c.header("Retry-After", String(Math.ceil(retryAfterMs / 1_000)));
    return c.json({ error: "market_data_unavailable", message: error instanceof Error ? error.message : "MOPAO chart request failed", ...(retryAfterMs ? { retryAfterMs } : {}) }, status === 429 ? 429 : status === 400 ? 400 : 502);
  }
});
api.get("/robinhood/pools/:address/live", async (c) => {
  if (!config.robinhoodWssUrl) return c.json({ error: "live_feed_unavailable", message: "Robinhood Chain live feed is not configured." }, 503);
  let pool: gecko.RobinhoodPool | null;
  try { pool = await gecko.pool(c.req.param("address")); }
  catch { return c.json({ error: "market_data_unavailable", message: "Could not load this pool for live updates." }, 502); }
  if (!pool) return c.json({ error: "pool_not_found" }, 404);
  return streamSSE(c, async (stream) => {
    let closed = false;
    const unsubscribe = subscribeRobinhoodPool(pool!, (update) => {
      if (!closed) void stream.writeSSE({ event: "price", data: JSON.stringify(update) }).catch(() => { closed = true; });
    });
    stream.onAbort(() => { closed = true; unsubscribe(); });
    await stream.writeSSE({ event: "ready", data: JSON.stringify({ source: "robinhood-wss", address: pool!.address }) });
    while (!closed) await new Promise((resolve) => setTimeout(resolve, 15_000));
    unsubscribe();
  });
});
api.get("/robinhood/pools/:address/ohlcv", async (c) => {
  try { return c.json(await gecko.ohlcv(c.req.param("address"))); }
  catch (error) {
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    const retryAfterMs = typeof error === "object" && error !== null && "retryAfterMs" in error ? Number(error.retryAfterMs) : undefined;
    if (status === 429 && retryAfterMs && Number.isFinite(retryAfterMs)) c.header("Retry-After", String(Math.ceil(retryAfterMs / 1_000)));
    return c.json({ error: "market_data_unavailable", message: error instanceof Error ? error.message : "MOPAO chart request failed", ...(retryAfterMs ? { retryAfterMs } : {}) }, status === 429 ? 429 : status === 400 ? 400 : 502);
  }
});
api.get("/robinhood/pools/:address", async (c) => {
  try {
    const result = await gecko.pool(c.req.param("address"));
    if (result) {
      rememberRobinhoodPools([result]);
      return c.json(result);
    }
    const listed = getMopaoListings().find((listing) => listing.poolAddress.toLowerCase() === c.req.param("address").toLowerCase());
    return listed ? c.json({ ...listed.pool, baseToken: { ...listed.pool.baseToken, name: listed.name, symbol: listed.symbol }, dataStatus: "mopao-snapshot", dataUpdatedAt: listed.listedAt }) : c.json({ error: "pool_not_found" }, 404);
  } catch (error) {
    const listed = getMopaoListings().find((listing) => listing.poolAddress.toLowerCase() === c.req.param("address").toLowerCase());
    if (listed) return c.json({ ...listed.pool, baseToken: { ...listed.pool.baseToken, name: listed.name, symbol: listed.symbol }, dataStatus: "mopao-snapshot", dataUpdatedAt: listed.listedAt });
    const status = typeof error === "object" && error !== null && "status" in error ? Number(error.status) : 502;
    if (status === 404) return c.json({ error: "pool_not_found" }, 404);
    const retryAfterMs = typeof error === "object" && error !== null && "retryAfterMs" in error ? Number(error.retryAfterMs) : undefined;
    if (status === 429 && retryAfterMs && Number.isFinite(retryAfterMs)) c.header("Retry-After", String(Math.ceil(retryAfterMs / 1_000)));
    return c.json({ error: "market_data_unavailable", message: error instanceof Error ? error.message : "Mopao Terminal market data request failed", ...(retryAfterMs ? { retryAfterMs } : {}) }, status === 429 ? 429 : status === 400 ? 400 : 502);
  }
});

api.get("/compare", async (c) => {
  const symbols = (c.req.query("symbols") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (symbols.length < 1) return c.json({ error: "symbols required" }, 400);
  return c.json(await market.compare(symbols, Number(c.req.query("days")) || 90));
});

// Automated brief: GET returns the latest (generating on first call), POST forces a refresh.
api.get("/brief", async (c) => {
  return c.json(await getBrief());
});
api.post("/brief/refresh", async (c) => {
  if (!adminAllowed(c.req.header(ADMIN_HEADER))) return c.json(OWNER_ONLY, 401);
  return c.json(await refreshBrief());
});

api.get("/status", async (c) => c.json(await status()));

// Move explainer: deterministic attribution, no LLM.
api.get("/explain", async (c) => {
  const symbol = (c.req.query("symbol") ?? "").trim();
  const window = (c.req.query("window") ?? "24h") as Window;
  if (!symbol) return c.json({ error: "symbol required" }, 400);
  if (!["1h", "24h", "7d"].includes(window)) return c.json({ error: "invalid window" }, 400);
  return c.json(await explainMove(/^\d+$/.test(symbol) ? Number(symbol) : symbol.toUpperCase(), window));
});

// Mopao Terminal noticed: findings feed and a manual scan trigger for demos.
api.get("/findings", (c) => c.json(findings()));
api.post("/watch/scan", async (c) => {
  if (!adminAllowed(c.req.header(ADMIN_HEADER))) return c.json(OWNER_ONLY, 401);
    const fresh = await scan();
  return c.json({ fresh, ...findings() });
});

// Portfolio analysis. Holdings arrive with the request, are priced and decomposed, and are
// discarded; nothing about a visitor's positions is stored on the server.
api.post("/portfolio", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { holdings?: Holding[] };
  const holdings = Array.isArray(body.holdings) ? body.holdings : [];
  if (holdings.length > 100) return c.json({ error: "too many holdings" }, 400);
  return c.json(await analyzePortfolio(holdings));
});

// Public health state for the Mopao Terminal Analyst service; never exposes its secret.
api.get("/keys", (c) => c.json(keyStatus()));

// What the Mopao Terminal Analyst service is spending, and the schedule and caps that bound it.
api.get("/usage", (c) => {
  const f = findings();
  return c.json({
    ...usageSummary(),
    schedule: { briefMinutes: BRIEF_REFRESH_MINUTES, scanMinutes: f.intervalMinutes, investigationsPerDay: f.dailyCap, investigationsToday: f.investigationsToday },
    sharedAnalyst: { perHour: LIMITS.perHour, perDay: LIMITS.perDay, usedToday: sharedQuestionsToday() },
    cmcBudget: budgetSummary(),
  });
});
// Unified story stream for the Home carousel.
api.get("/stream", (c) => c.json(stream()));

// Automation switch: pauses the scheduled brief and the watch loop (manual runs still work).
api.get("/automation", (c) => c.json({ automationPaused: getSettings().automationPaused, adminLocked: adminToken() !== null }));
api.post("/automation", async (c) => {
  if (!adminAllowed(c.req.header(ADMIN_HEADER))) return c.json(OWNER_ONLY, 401);
  const body = (await c.req.json().catch(() => ({}))) as { paused?: boolean };
  return c.json({ automationPaused: setAutomationPaused(Boolean(body.paused)).automationPaused, adminLocked: adminToken() !== null });
});

// Read-only conversation shares.
api.post("/share", async (c) => {
  const body = (await c.req.json().catch(() => ({}))) as { title?: unknown; messages?: unknown };
  try {
    const s = createShare(body);
    return c.json({ id: s.id, url: `/s/${s.id}` });
  } catch (err) {
    return c.json({ error: err instanceof Error ? err.message : String(err) }, 400);
  }
});
api.get("/share/:id", (c) => {
  const s = readShare(c.req.param("id"));
  return s ? c.json(s) : c.json({ error: "not found" }, 404);
});

/** Relay to the public Robinhood Chain RPC for visitors whose internet provider blocks it. */
// Tried in order: the official one limits requests coming from our server, so it goes last.
const UPSTREAMS = ["https://robinhood-rpc.publicnode.com", "https://robinhood.drpc.org", "https://4663.rpc.thirdweb.com", "https://rpc.mainnet.chain.robinhood.com/"];

// Reading the chain, plus sending a transaction the visitor has already signed. Nothing here can spend from a wallet.
const ALLOWED = new Set([
  "eth_blockNumber", "eth_call", "eth_chainId", "eth_estimateGas", "eth_feeHistory", "eth_gasPrice", "eth_getBalance", "eth_getBlockByNumber",
  "eth_getCode", "eth_getTransactionByHash", "eth_getTransactionCount", "eth_getTransactionReceipt", "eth_maxPriorityFeePerGas", "eth_sendRawTransaction",
]);
const MAX_BODY = 64_000;
const MAX_BATCH = 20;

const refuse = (status: number, error: string) => Response.json({ error }, { status, headers: { "Cache-Control": "no-store" } });

export async function relayRpc(request: Request): Promise<Response> {
  if (request.method !== "POST") return refuse(405, "POST only");
  const body = await request.text();
  if (body.length > MAX_BODY) return refuse(413, "Request too large");
  let calls: unknown[];
  try {
    const parsed = JSON.parse(body);
    calls = Array.isArray(parsed) ? parsed : [parsed];
  } catch {
    return refuse(400, "Invalid JSON");
  }
  const allowed = (call: unknown) => ALLOWED.has(String((call as { method?: unknown } | null)?.method));
  if (!calls.length || calls.length > MAX_BATCH || !calls.every(allowed)) return refuse(403, "Method not allowed");
  for (const url of UPSTREAMS) {
    try {
      const upstream = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, signal: AbortSignal.timeout(5_000) });
      if (upstream.ok) return new Response(upstream.body, { headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });
    } catch { /* try the next one */ }
  }
  return refuse(502, "Robinhood RPC unavailable");
}

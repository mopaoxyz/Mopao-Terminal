import { config } from "../config.js";

const CHAIN_ID = 4663n;
const TRANSFER_TOPIC = "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export interface VerifiedListingPayment {
  transactionHash: string;
  sender: string;
  recipient: string;
  tokenAddress: string;
  amount: string;
  amountBaseUnits: string;
  blockNumber: string;
  verifiedAt: string;
}

function rpcError(message: string, status: number): Error & { status: number } {
  return Object.assign(new Error(message), { status });
}

async function rpc<T>(method: string, params: unknown[]): Promise<T> {
  let response: Response;
  try {
    response = await fetch(config.robinhoodRpcUrl, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
      signal: AbortSignal.timeout(12_000),
    });
  } catch {
    throw rpcError("Robinhood Chain RPC is unavailable. The payment has not been verified; please retry shortly.", 503);
  }
  if (!response.ok) throw rpcError(`Robinhood Chain RPC returned HTTP ${response.status}.`, response.status === 429 ? 429 : 503);
  const body = await response.json().catch(() => null) as { result?: T; error?: { message?: string } } | null;
  if (!body || body.error || body.result === undefined) throw rpcError(body?.error?.message ?? "Robinhood Chain RPC returned an invalid response.", 503);
  return body.result;
}

const addressFromTopic = (topic: string | undefined) => topic && /^0x[0-9a-f]{64}$/i.test(topic) ? `0x${topic.slice(-40)}`.toLowerCase() : "";

export async function verifyListingPayment(transactionHashInput: string): Promise<VerifiedListingPayment> {
  if (!/^0x[a-fA-F0-9]{64}$/.test(transactionHashInput)) throw rpcError("Enter a valid Robinhood Chain transaction hash.", 400);
  if (!config.mopaoListingPaymentAddress || !config.mopaoUsdgAddress) throw rpcError("Mopao Listing payment verification is not configured on this server.", 503);

  const transactionHash = transactionHashInput.toLowerCase();
  const chainId = BigInt(await rpc<string>("eth_chainId", []));
  if (chainId !== CHAIN_ID) throw rpcError("The configured payment RPC is not connected to Robinhood Chain (4663).", 503);

  const [receipt, transaction, latestBlock, decimalsResult] = await Promise.all([
    rpc<null | { status?: string; blockNumber?: string; logs?: Array<{ address?: string; topics?: string[]; data?: string }> }>("eth_getTransactionReceipt", [transactionHash]),
    rpc<null | { from?: string }>("eth_getTransactionByHash", [transactionHash]),
    rpc<string>("eth_blockNumber", []),
    rpc<string>("eth_call", [{ to: config.mopaoUsdgAddress, data: "0x313ce567" }, "latest"]),
  ]);

  if (!receipt || !transaction) throw rpcError("Transaction not found yet. Wait for it to confirm, then retry.", 425);
  if (receipt.status !== "0x1") throw rpcError("This transaction did not succeed on Robinhood Chain.", 422);
  if (!receipt.blockNumber || !/^0x[0-9a-f]+$/i.test(receipt.blockNumber)) throw rpcError("The transaction receipt has no valid block number.", 422);
  const confirmations = BigInt(latestBlock) - BigInt(receipt.blockNumber) + 1n;
  if (confirmations < 2n) throw rpcError("Waiting for one more Robinhood Chain confirmation. Retry in a moment.", 425);

  if (!/^0x[0-9a-f]+$/i.test(decimalsResult)) throw rpcError("Could not read USDG token decimals from Robinhood Chain.", 503);
  const decimals = Number(BigInt(decimalsResult));
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw rpcError("USDG returned invalid token decimals.", 503);
  const requiredAmount = 30n * (10n ** BigInt(decimals));
  const txSender = (transaction.from ?? "").toLowerCase();
  const transfer = (receipt.logs ?? []).find((log) => {
    if (log.address?.toLowerCase() !== config.mopaoUsdgAddress.toLowerCase()) return false;
    const topics = log.topics ?? [];
    if (topics[0]?.toLowerCase() !== TRANSFER_TOPIC || addressFromTopic(topics[1]) !== txSender) return false;
    if (addressFromTopic(topics[2]) !== config.mopaoListingPaymentAddress.toLowerCase() || !/^0x[0-9a-f]+$/i.test(log.data ?? "")) return false;
    return BigInt(log.data!) === requiredAmount;
  });
  if (!transfer) throw rpcError("No successful transfer of exactly 30 USDG to the Mopao Listing payment address was found in this transaction.", 422);

  return {
    transactionHash,
    sender: txSender,
    recipient: config.mopaoListingPaymentAddress.toLowerCase(),
    tokenAddress: config.mopaoUsdgAddress.toLowerCase(),
    amount: "30",
    amountBaseUnits: requiredAmount.toString(),
    blockNumber: BigInt(receipt.blockNumber).toString(),
    verifiedAt: new Date().toISOString(),
  };
}

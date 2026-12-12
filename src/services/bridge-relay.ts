import { bridgeConfiguration } from "./bridge-config.js";

const RELAY_API = "https://api.relay.link";
const EVM_NATIVE = "0x0000000000000000000000000000000000000000";
const SOL_NATIVE = "11111111111111111111111111111111";
const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const SOL_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const REQUEST_ID = /^0x[a-fA-F0-9]{64}$/;

const APPROVE_SELECTOR = "0x095ea7b3";

/** App network id → Relay chain id and the network's own coin. Any token on these networks can be swapped. */
export const BRIDGE_CHAINS: Record<string, { relayId: number; native: string; vm: "evm" | "svm" }> = {
  "501": { relayId: 792703809, native: SOL_NATIVE, vm: "svm" },
  "56": { relayId: 56, native: EVM_NATIVE, vm: "evm" },
  "1": { relayId: 1, native: EVM_NATIVE, vm: "evm" },
  "8453": { relayId: 8453, native: EVM_NATIVE, vm: "evm" },
  "4663": { relayId: 4663, native: EVM_NATIVE, vm: "evm" },
  "99901": { relayId: 99901, native: EVM_NATIVE, vm: "evm" },
};

export class BridgeError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** An empty token means the network's own coin. */
type QuoteInput = { from: string; to: string; fromToken: string; toToken: string; amount: string; user: string; recipient: string };

function headers() {
  const key = process.env.RELAY_API_KEY?.trim();
  return { "Content-Type": "application/json", ...(key ? { "x-api-key": key } : {}) };
}

function validAddress(vm: "evm" | "svm", address: string) {
  return vm === "evm" ? EVM_ADDRESS.test(address) : SOL_ADDRESS.test(address);
}

type Amount = { amount?: string; amountFormatted?: string; amountUsd?: string; currency?: { symbol?: string } };
const money = (a?: Amount) => a ? { amount: a.amount ?? null, formatted: a.amountFormatted ?? null, usd: a.amountUsd ?? null, symbol: a.currency?.symbol ?? null } : null;

export async function bridgeQuote(input: QuoteInput) {
  const config = bridgeConfiguration();
  if (!config.feeRecipient) throw new BridgeError("Bridge fee recipient is not configured.", 503);
  const origin = BRIDGE_CHAINS[input.from], destination = BRIDGE_CHAINS[input.to];
  if (!origin || !destination) throw new BridgeError("Unsupported network.");
  const sell = input.fromToken || origin.native, buy = input.toToken || destination.native;
  if (!validAddress(origin.vm, sell) || !validAddress(destination.vm, buy)) throw new BridgeError("Token address is invalid.");
  const sameToken = (a: string, b: string) => origin.vm === "evm" ? a.toLowerCase() === b.toLowerCase() : a === b;
  if (origin === destination && sameToken(sell, buy)) throw new BridgeError("Choose two different tokens.");
  const sellsNative = sameToken(sell, origin.native);
  if (!/^[1-9][0-9]{0,35}$/.test(input.amount)) throw new BridgeError("Enter a valid amount.");
  if (!validAddress(origin.vm, input.user)) throw new BridgeError("Source wallet address is invalid.");
  if (!validAddress(destination.vm, input.recipient)) throw new BridgeError("Destination wallet address is invalid.");

  const response = await fetch(`${RELAY_API}/quote/v2`, {
    method: "POST",
    headers: headers(),
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({
      user: input.user,
      recipient: input.recipient,
      originChainId: origin.relayId,
      destinationChainId: destination.relayId,
      originCurrency: sell,
      destinationCurrency: buy,
      amount: input.amount,
      tradeType: "EXACT_INPUT",
      appFees: [{ recipient: config.feeRecipient, fee: String(config.feeBps) }],
    }),
  });
  const body = await response.json().catch(() => null) as Record<string, any> | null;
  if (!response.ok || !body) throw new BridgeError(body?.message || "Quote unavailable. Try a different amount.", response.status >= 500 ? 502 : 400);

  // Only accept plain transaction steps on the origin chain, signed by the user's own wallet.
  const steps = (body.steps as any[] ?? []).filter(step => step.items?.length);
  if (!steps.length) throw new BridgeError("Quote returned no executable steps.", 502);
  let spent = 0n;
  const txs = steps.map(step => {
    if (step.kind !== "transaction" || step.items.length !== 1) throw new BridgeError("Unsupported bridge step.", 502);
    const data = step.items[0].data ?? {};
    if (origin.vm === "evm") {
      if (Number(data.chainId) !== origin.relayId) throw new BridgeError("Quote chain mismatch.", 502);
      if (String(data.from).toLowerCase() !== input.user.toLowerCase()) throw new BridgeError("Quote signer mismatch.", 502);
      if (!EVM_ADDRESS.test(String(data.to))) throw new BridgeError("Quote transaction rejected.", 502);
      // Never more of the network's coin than typed, and none at all when a token is being sold.
      spent += BigInt(data.value ?? "0");
      if (spent > (sellsNative ? BigInt(input.amount) : 0n)) throw new BridgeError("Quote transaction rejected.", 502);
      const call = String(data.data ?? "0x").toLowerCase();
      // The only call allowed on the sold token itself is an approval, and never for more than is being sold.
      const touchesToken = !sellsNative && sameToken(String(data.to), sell);
      if (touchesToken || call.startsWith(APPROVE_SELECTOR)) {
        if (!touchesToken || !call.startsWith(APPROVE_SELECTOR) || call.length !== 138 || BigInt("0x" + call.slice(74)) > BigInt(input.amount)) throw new BridgeError("Quote approval rejected.", 502);
      }
      return { vm: "evm" as const, chainId: origin.relayId, to: data.to as string, data: (data.data ?? "0x") as string, value: String(data.value ?? "0") };
    }
    if (!Array.isArray(data.instructions)) throw new BridgeError("Quote transaction rejected.", 502);
    const signers = new Set(data.instructions.flatMap((ix: any) => ix.keys.filter((k: any) => k.isSigner).map((k: any) => k.pubkey)));
    if (signers.size !== 1 || !signers.has(input.user)) throw new BridgeError("Quote signer mismatch.", 502);
    return { vm: "svm" as const, instructions: data.instructions, addressLookupTableAddresses: (data.addressLookupTableAddresses ?? []) as string[] };
  });

  const fees = body.fees ?? {};
  const details = body.details ?? {};
  return {
    requestId: (steps[0].requestId ?? body.requestId) as string,
    txs,
    out: money(details.currencyOut),
    minOut: details.currencyOut?.minimumAmount ?? null,
    in: money(details.currencyIn),
    fees: { gas: money(fees.gas), relayer: money(fees.relayer), app: money(fees.app) },
    timeEstimate: typeof details.timeEstimate === "number" ? details.timeEstimate : null,
    expiresAt: Date.now() + 30_000,
  };
}

export type BridgeToken = { chain: string; address: string; symbol: string; name: string; decimals: number; logo: string | null; verified: boolean };

/** CoinGecko publishes the contracts it tracks on each network. Being on that list marks a token as verified. */
const COINGECKO_PLATFORMS: Record<string, string> = { "501": "solana", "56": "binance-smart-chain", "1": "ethereum", "8453": "base", "4663": "robinhood" };
const LIST_LIFETIME = 6 * 60 * 60_000;
const tokenLists = new Map<string, { at: number; addresses: Set<string> }>();
const addressKey = (chain: string, address: string) => chain === "501" ? address : address.toLowerCase();

async function coinGeckoList(chain: string): Promise<Set<string>> {
  const saved = tokenLists.get(chain);
  const platform = COINGECKO_PLATFORMS[chain];
  if (!platform || (saved && Date.now() - saved.at < LIST_LIFETIME)) return saved?.addresses ?? new Set();
  try {
    const response = await fetch(`https://tokens.coingecko.com/${platform}/all.json`, { signal: AbortSignal.timeout(6_000) });
    const body = await response.json() as { tokens?: { address?: string }[] };
    if (!response.ok || !body.tokens?.length) throw new Error("empty list");
    const addresses = new Set(body.tokens.map(t => addressKey(chain, String(t.address))));
    tokenLists.set(chain, { at: Date.now(), addresses });
    return addresses;
  } catch {
    // Search still works without it: the last list, or only Relay's own marks.
    return saved?.addresses ?? new Set();
  }
}

/** Token search on one network, by name, symbol or contract address. An empty search lists the popular ones. */
export async function bridgeTokens(chain: string, query: string): Promise<BridgeToken[]> {
  const network = BRIDGE_CHAINS[chain];
  if (!network) throw new BridgeError("Unsupported network.");
  const term = query.trim().slice(0, 64);
  const search = !term ? { defaultList: true } : validAddress(network.vm, term) ? { address: term, useExternalSearch: true } : { term, useExternalSearch: true };
  const listed = coinGeckoList(chain);
  const response = await fetch(`${RELAY_API}/currencies/v2`, {
    method: "POST",
    headers: headers(),
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ chainIds: [network.relayId], limit: 30, ...search }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !Array.isArray(body)) throw new BridgeError("Token search unavailable.", 502);
  const known = await listed;
  return (body.flat() as any[])
    .filter(t => t.chainId === network.relayId && validAddress(network.vm, String(t.address)) && Number.isInteger(t.decimals) && t.symbol)
    .map(t => ({
      chain,
      address: String(t.address),
      symbol: String(t.symbol).slice(0, 20),
      name: String(t.name ?? t.symbol).slice(0, 60),
      decimals: t.decimals,
      logo: typeof t.metadata?.logoURI === "string" && t.metadata.logoURI.startsWith("https://") ? t.metadata.logoURI : null,
      verified: t.metadata?.verified === true || known.has(addressKey(chain, String(t.address))),
    }))
    // Verified ones first, so a copy with the same name never sits above the real token.
    .sort((a, b) => Number(b.verified) - Number(a.verified));
}

export async function bridgeStatus(requestId: string) {
  if (!REQUEST_ID.test(requestId)) throw new BridgeError("Invalid request id.");
  const response = await fetch(`${RELAY_API}/intents/status/v3?requestId=${requestId}`, { headers: headers(), signal: AbortSignal.timeout(10_000) });
  const body = await response.json().catch(() => null) as Record<string, any> | null;
  if (!response.ok || !body) throw new BridgeError("Status unavailable.", 502);
  return {
    status: String(body.status ?? "waiting"),
    inTxHashes: (body.inTxHashes ?? []) as string[],
    txHashes: (body.txHashes ?? []) as string[],
    failReason: body.failReason ?? null,
    refundFailReason: body.refundFailReason ?? null,
  };
}

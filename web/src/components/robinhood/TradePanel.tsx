import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAccount, useBalance, useConnect, usePublicClient, useSwitchChain, useWalletClient } from "wagmi";
import { encodeFunctionData, formatEther, formatUnits, isAddress, parseUnits, type Address, type Hex } from "viem";
import { ArrowDownUp, Check, ExternalLink, LoaderCircle, LockKeyhole, ShieldAlert, Wallet } from "lucide-react";
import clsx from "clsx";
import { api, type RobinhoodPool, type RobinhoodSwapQuote } from "../../lib/api";
import { robinhoodChain } from "../../lib/wallet";
import { approvalStep, percentageSpend } from "../../lib/swap";
import { AUTO_DISCOVERY_SLIPPAGE_BPS, MANUAL_SLIPPAGE_DEFAULT_BPS, autoSlippageBps, selectedSlippageBps, swapQuoteQueryKey, type SlippageMode } from "../../lib/slippage";
import { Card, CardTitle } from "../ui/Card";
import { MopaoSelect, OptionIcon } from "../ui/MopaoSelect";

const NATIVE = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" as const;
const ZERO_ADDRESS = "0x0000000000000000000000000000000000000000";
// Global Dollar (USDG) on Robinhood Chain (chain ID 4663).
const USDG = "0x5fc5360D0400a0Fd4f2af552ADD042D716F1d168" as const;
const TOKEN_ABI = [
  { type: "function", name: "decimals", stateMutability: "view", inputs: [], outputs: [{ type: "uint8" }] },
  { type: "function", name: "allowance", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "spender", type: "address" }], outputs: [{ type: "uint256" }] },
  { type: "function", name: "approve", stateMutability: "nonpayable", inputs: [{ name: "spender", type: "address" }, { name: "amount", type: "uint256" }], outputs: [{ type: "bool" }] },
] as const;
const SLIPPAGE_OPTIONS = [10, 50, 100, 200, 500];

type Asset = { address: string; name: string; symbol: string; imageUrl: string | null; native?: boolean; assetIcon?: "eth" | "usdg" };
type Eip1193Provider = { request: (args: { method: string; params?: unknown[] }) => Promise<unknown> };
function same(a?: string, b?: string) { return Boolean(a && b && a.toLowerCase() === b.toLowerCase()); }
function short(address: string) { return `${address.slice(0, 6)}…${address.slice(-4)}`; }
function errorMessage(error: unknown) {
  const code = typeof error === "object" && error !== null && "code" in error ? Number((error as { code?: unknown }).code) : undefined;
  if (code === 4001) return "Request declined in wallet.";
  return error instanceof Error ? error.message : "Wallet request failed. Check your wallet and retry.";
}
function trimDecimal(value: string) { return value.includes(".") ? value.replace(/0+$/, "").replace(/\.$/, "") : value; }
function amountFromBalance(value: bigint, decimals: number, percent: number) { return trimDecimal(formatUnits(value * BigInt(percent) / 100n, decimals)); }
function formatted(value: string, decimals: number, max = 8) {
  try { const raw = formatUnits(BigInt(value), decimals); const [whole, fraction = ""] = raw.split("."); return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 }).format(BigInt(whole))}${fraction ? `.${fraction.slice(0, max).replace(/0+$/, "")}` : ""}`; }
  catch { return "—"; }
}
function accountError(error: unknown) {
  const message=errorMessage(error);
  return /provider.*not found|providernotfound/i.test(message) ? "Wallet extension was not detected. Unlock your wallet and allow access to this site, then detect the wallet again." : message;
}

function poolAssets(pools: RobinhoodPool[]): Asset[] {
  const map = new Map<string, Asset>();
  for (const pool of pools) for (const token of [pool.baseToken, pool.quoteToken]) {
    if (!isAddress(token.address) || same(token.address, ZERO_ADDRESS) || token.isTokenizedStock) continue;
    const key = token.address.toLowerCase();
    if (!map.has(key)) map.set(key, { address: token.address, name: token.name ?? token.symbol ?? short(token.address), symbol: token.symbol ?? "TOKEN", imageUrl: token.imageUrl });
  }
  map.set(NATIVE, { address: NATIVE, name: "Ether", symbol: "ETH", imageUrl: null, native: true, assetIcon: "eth" });
  // Pin the chain-specific USDG contract so it remains available even when its
  // pool is not on the currently loaded market page. Never resolve by symbol.
  map.set(USDG.toLowerCase(), { address: USDG, name: "Global Dollar", symbol: "USDG", imageUrl: null, assetIcon: "usdg" });
  return [...map.values()];
}

export function TradePanel({ market, stockPreview = false, embedded = false }: { market: RobinhoodPool; stockPreview?: boolean; embedded?: boolean }) {
  const stockMode = stockPreview;
  const quoteLifetime = stockMode ? 10_000 : 30_000;
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const account = useAccount();
  const { connectors, connectAsync, isPending: connecting } = useConnect();
  const { switchChainAsync, isPending: switching } = useSwitchChain();
  const { data: walletClient } = useWalletClient({ chainId: robinhoodChain.id });
  const publicClient = usePublicClient({ chainId: robinhoodChain.id });
  const connected = account.isConnected && Boolean(account.address);
  const detectedWallets=useQuery({queryKey:["available-browser-wallets",connectors.map(c=>c.uid).join(":")],queryFn:async()=>{
    const results=await Promise.all(connectors.map(async connector=>{try{const provider=await connector.getProvider() as {request?:unknown;isMetaMask?:boolean;isRabby?:boolean}|undefined;return provider&&typeof provider.request==="function"?{connector,provider,label:connector.name==="Injected"?provider.isRabby?"Rabby":provider.isMetaMask?"MetaMask":"Browser Wallet":connector.name}:null;}catch{return null;}}));
    // Prefer the named EIP-6963 connector over its generic injected duplicate.
    const available=results.filter((item):item is NonNullable<typeof item>=>item!==null).sort((a,b)=>Number(a.connector.id==="injected")-Number(b.connector.id==="injected"));
    return available.filter((item,index)=>available.findIndex(other=>other.provider===item.provider || other.label.toLowerCase()===item.label.toLowerCase())===index);
  },enabled:!connected,refetchInterval:!connected?3000:false,staleTime:1000});
  const onRobinhood = connected && account.chainId === robinhoodChain.id;
  const [side, setSide] = useState<"buy" | "sell">("buy");
  const [quoteAssetAddress, setQuoteAssetAddress] = useState(market.quoteToken.address);
  const [amount, setAmount] = useState("");
  const [slippageMode, setSlippageMode] = useState<SlippageMode>("manual");
  const [manualSlippageBps, setManualSlippageBps] = useState(MANUAL_SLIPPAGE_DEFAULT_BPS);
  const [autoSlippage, setAutoSlippage] = useState<{ context: string; bps: number | null } | null>(null);
  // Addresses are looked up in lowercase below; normalize the native sentinel too.
  const [decimalsByAddress, setDecimalsByAddress] = useState<Record<string, number>>({ [NATIVE.toLowerCase()]: 18 });
  const [localError, setLocalError] = useState<string | null>(null);
  const [review, setReview] = useState<RobinhoodSwapQuote | null>(null);
  const [reviewContext, setReviewContext] = useState<string | null>(null);
  const [action, setAction] = useState<"approve" | "swap" | null>(null);
  const [hash, setHash] = useState<Hex | null>(null);
  const [receiptStatus, setReceiptStatus] = useState<"pending" | "success" | "reverted" | null>(null);
  const [allowanceRecord, setAllowanceRecord] = useState<{ key: string; value: bigint } | null>(null);
  const [debouncedAmount, setDebouncedAmount] = useState("");
  const [now, setNow] = useState(0);
  const marketList = useQuery({ queryKey: ["robinhood-pools", 1], queryFn: () => api.robinhoodPools(1), staleTime: 60_000, enabled: !stockMode });

  const markets = useMemo(() => {
    const pageObjects = queryClient.getQueriesData<{ pools?: RobinhoodPool[] }>({ queryKey: ["robinhood-pools"] }).flatMap(([, page]) => page?.pools ?? []);
    const all = stockMode ? [market] : [...pageObjects, ...(marketList.data?.pools ?? []), market];
    const unique = new Map<string, RobinhoodPool>();
    for (const item of all) unique.set(item.address.toLowerCase(), item);
    return [...unique.values()];
  }, [market, marketList.data?.pools, queryClient, stockMode]);
  const assets = useMemo(() => poolAssets(markets), [markets]);
  const tokenAddress = market.baseToken.address;
  const tokenAsset = useMemo(() => assets.find((asset) => same(asset.address, tokenAddress)) ?? { address: tokenAddress, name: market.baseToken.name ?? "Token", symbol: market.baseToken.symbol ?? "TOKEN", imageUrl: market.baseToken.imageUrl }, [assets, market.baseToken.imageUrl, market.baseToken.name, market.baseToken.symbol, tokenAddress]);
  const allowedQuoteAssets = useMemo(() => {
    const found = new Map<string, Asset>();
    found.set(NATIVE, assets.find((asset) => asset.native)!);
    const usdg = assets.find((asset) => same(asset.address, USDG));
    if (usdg && !same(usdg.address, tokenAddress)) found.set(usdg.address.toLowerCase(), usdg);
    for (const item of markets) {
      if (!same(item.baseToken.address, tokenAddress) || !isAddress(item.quoteToken.address) || item.quoteToken.isTokenizedStock) continue;
      const asset = assets.find((candidate) => same(candidate.address, item.quoteToken.address));
      if (asset) found.set(asset.address.toLowerCase(), asset);
    }
    if (isAddress(market.quoteToken.address) && !market.quoteToken.isTokenizedStock) {
      const pair = assets.find((asset) => same(asset.address, market.quoteToken.address));
      if (pair) found.set(pair.address.toLowerCase(), pair);
    }
    return [...found.values()];
  }, [assets, market, markets, tokenAddress]);
  const selectedQuote = allowedQuoteAssets.find((asset) => same(asset.address, quoteAssetAddress)) ?? allowedQuoteAssets.find((asset) => same(asset.address, market.quoteToken.address)) ?? allowedQuoteAssets[0];
  const sellAsset = side === "buy" ? selectedQuote : tokenAsset;
  const buyAsset = side === "buy" ? tokenAsset : selectedQuote;
  const isNativeSell = Boolean(sellAsset.native);
  const sellDecimals = decimalsByAddress[sellAsset.address.toLowerCase()];
  const buyDecimals = decimalsByAddress[buyAsset.address.toLowerCase()];
  const status = useQuery({ queryKey: ["robinhood-swap-status", stockMode], queryFn: () => stockMode ? Promise.resolve({ configured: true, chainId: 4663 }) : api.robinhoodSwapStatus(), staleTime: 60_000, retry: false });
  const nativeBalance = useBalance({ address: account.address, chainId: robinhoodChain.id, query: { enabled: onRobinhood, staleTime: 15_000 } });
  const sellBalance = useBalance({ address: account.address, token: isNativeSell ? undefined : sellAsset.address as Address, chainId: robinhoodChain.id, query: { enabled: onRobinhood && isAddress(sellAsset.address), staleTime: 10_000 } });
  const stockGasPrice = useQuery({ queryKey: ["stock-gas-price", account.chainId], queryFn: () => publicClient!.getGasPrice(), enabled: stockMode && onRobinhood && isNativeSell && Boolean(publicClient), staleTime: 15_000, refetchInterval: 15_000, retry: 1 });

  useEffect(() => {
    const addresses = [tokenAsset, selectedQuote].filter((asset) => !asset.native && isAddress(asset.address));
    let active = true;
    for (const asset of addresses) {
      const key = asset.address.toLowerCase();
      if (decimalsByAddress[key] !== undefined || !publicClient) continue;
      void publicClient.readContract({ address: asset.address as Address, abi: TOKEN_ABI, functionName: "decimals" })
        .then((decimals) => { if (active && Number(decimals) <= 255) setDecimalsByAddress((current) => ({ ...current, [key]: Number(decimals) })); })
        .catch(() => { if (active) setDecimalsByAddress((current) => ({ ...current, [key]: -1 })); });
    }
    return () => { active = false; };
  }, [decimalsByAddress, publicClient, selectedQuote, tokenAsset]);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedAmount(amount.trim()), 400);
    return () => window.clearTimeout(timer);
  }, [amount]);
  useEffect(() => {
    const timer = window.setTimeout(() => setNow(Date.now()), 0);
    const interval = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => { window.clearTimeout(timer); window.clearInterval(interval); };
  }, []);

  const sellAmount = useMemo(() => {
    if (!debouncedAmount || sellDecimals === undefined || sellDecimals < 0) return "";
    try { return parseUnits(debouncedAmount, sellDecimals).toString(); } catch { return ""; }
  }, [debouncedAmount, sellDecimals]);
  const autoContext = `${sellAsset.address.toLowerCase()}:${buyAsset.address.toLowerCase()}:${sellAmount}:${account.address?.toLowerCase() ?? ""}`;
  const currentAuto = autoSlippage?.context === autoContext ? autoSlippage : null;
  const autoBps = currentAuto?.bps ?? null;
  const slippageBps = selectedSlippageBps(slippageMode, manualSlippageBps, autoBps);
  const quoteSlippageBps = slippageBps ?? AUTO_DISCOVERY_SLIPPAGE_BPS;
  const autoPending = slippageMode === "auto" && currentAuto === null;
  const autoUnavailable = slippageMode === "auto" && currentAuto !== null && currentAuto.bps === null;
  const quoteEnabled = Boolean(status.data?.configured && onRobinhood && account.address && sellAmount && sellAsset.address !== buyAsset.address && buyDecimals !== undefined && buyDecimals >= 0 && !autoUnavailable);
  const quote = useQuery({
    queryKey: [stockMode ? "stock-kyber" : "crypto-0x", ...swapQuoteQueryKey({ sellToken: sellAsset.address, buyToken: buyAsset.address, sellAmount, taker: account.address, slippageBps: quoteSlippageBps })],
    queryFn: () => (stockMode ? api.stockSwapQuote : api.robinhoodSwapQuote)({ sellToken: sellAsset.address, buyToken: buyAsset.address, sellAmount, taker: account.address!, slippageBps: quoteSlippageBps }),
    enabled: quoteEnabled,
    staleTime: 0,
    refetchInterval: quoteEnabled ? stockMode ? 5_000 : 15_000 : false,
    refetchOnWindowFocus: false,
    retry: false,
  });

  useEffect(() => {
    if (slippageMode !== "auto" || !autoPending || !quote.data || quote.data.slippageBps !== AUTO_DISCOVERY_SLIPPAGE_BPS) return;
    const calculated = autoSlippageBps(quote.data.route);
    setAutoSlippage({ context: autoContext, bps: calculated });
    setReview(null);
  }, [autoContext, autoPending, quote.data, slippageMode]);

  const currentReviewContext = `${account.address?.toLowerCase() ?? ""}:${account.chainId ?? ""}:${market.address.toLowerCase()}`;
  const activeReview = review && reviewContext === currentReviewContext ? review : null;
  const spender = activeReview?.allowanceSpender ?? activeReview?.allowanceTarget ?? quote.data?.allowanceSpender ?? quote.data?.allowanceTarget;
  const allowanceKey = `${account.address?.toLowerCase() ?? ""}:${sellAsset.address.toLowerCase()}:${spender?.toLowerCase() ?? ""}`;
  const allowance = allowanceRecord?.key === allowanceKey ? allowanceRecord.value : null;
  useEffect(() => {
    if (!onRobinhood || !account.address || !publicClient || !spender || isNativeSell || !isAddress(sellAsset.address)) return;
    let active = true;
    void publicClient.readContract({ address: sellAsset.address as Address, abi: TOKEN_ABI, functionName: "allowance", args: [account.address, spender as Address] })
      .then((value) => { if (active) setAllowanceRecord({ key: allowanceKey, value }); })
      .catch((error) => { if (active) setLocalError(`Could not read token allowance: ${errorMessage(error)}`); });
    return () => { active = false; };
  }, [account.address, allowanceKey, hash, isNativeSell, onRobinhood, publicClient, sellAsset.address, spender]);

  const approval = quote.data ? approvalStep(isNativeSell, allowance, BigInt(quote.data.sellAmount)) : "unavailable";
  const enoughAllowance = approval === "none";
  const quoteFresh = Boolean(quote.data && now > 0 && now - quote.data.quotedAt < quoteLifetime);
  const reviewFresh = Boolean(activeReview && now > 0 && now - activeReview.quotedAt < quoteLifetime);
  const balanceSufficient = Boolean(quote.data && sellBalance.data && sellBalance.data.value >= BigInt(quote.data.sellAmount));
  const feeWei = quote.data?.totalNetworkFeeWei ? BigInt(quote.data.totalNetworkFeeWei) : null;
  const stockGasEstimate = quote.data?.transaction.gas ? BigInt(quote.data.transaction.gas) : 1_000_000n;
  const stockGasReserve = isNativeSell && stockGasPrice.data !== undefined ? (stockGasEstimate * stockGasPrice.data * 2n > 10_000_000_000_000n ? stockGasEstimate * stockGasPrice.data * 2n : 10_000_000_000_000n) : 0n;
  const amountInputError = amount && !sellAmount ? "Enter a valid amount using the token's displayed precision." : null;

  async function executeApproval() {
    let submitted = false;
    setLocalError(null); setAction("approve"); setReceiptStatus(null); setHash(null);
    try {
      const currentQuote = activeReview ?? quote.data;
      const approvalSpender = currentQuote?.allowanceSpender ?? currentQuote?.allowanceTarget;
      if (!currentQuote || !account.address || account.chainId !== robinhoodChain.id || !walletClient || !publicClient || !approvalSpender || isNativeSell) throw new Error("A current quote, supported wallet, and Robinhood Chain connection are required.");
      if (Date.now() - currentQuote.quotedAt >= quoteLifetime) throw new Error("This quote has expired. Request a fresh quote before approving.");
      if (allowance === null) throw new Error("Token allowance could not be read. Retry after the Robinhood RPC is available.");
      const approvedAmount = allowance > 0n && allowance < BigInt(currentQuote.sellAmount) ? 0n : BigInt(currentQuote.sellAmount);
      const data = encodeFunctionData({ abi: TOKEN_ABI, functionName: "approve", args: [approvalSpender as Address, approvedAmount] });
      await publicClient.call({ account: account.address, to: sellAsset.address as Address, data });
      const gas = await publicClient.estimateGas({ account: account.address, to: sellAsset.address as Address, data });
      const gasPrice = await publicClient.getGasPrice();
      if (!nativeBalance.data || nativeBalance.data.value < gas * gasPrice) throw new Error("Not enough Robinhood ETH to pay the estimated approval network fee.");
      if (await walletClient.getChainId() !== robinhoodChain.id) throw new Error("Wallet network changed. Switch back to Robinhood Chain and review the quote again.");
      const txHash = await walletClient.sendTransaction({ account: account.address, chain: robinhoodChain, to: sellAsset.address as Address, data, gas });
      submitted = true; setHash(txHash); setReceiptStatus("pending"); setReview(null);
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, confirmations: 1, timeout: 120_000 });
      setReceiptStatus(receipt.status === "success" ? "success" : "reverted");
      if (receipt.status === "success") {
        if (approvalSpender && account.address) {
          const refreshed = await publicClient.readContract({ address: sellAsset.address as Address, abi: TOKEN_ABI, functionName: "allowance", args: [account.address, approvalSpender as Address] });
          setAllowanceRecord({ key: allowanceKey, value: refreshed });
        }
        await quote.refetch();
      }
    } catch (error) { setLocalError(errorMessage(error)); if (!submitted) setReceiptStatus(null); }
    finally { setAction(null); }
  }

  async function executeSwap() {
    let submitted = false;
    setLocalError(null); setAction("swap"); setReceiptStatus(null); setHash(null);
    try {
      const currentQuote = activeReview;
      if (!currentQuote || !account.address || account.chainId !== robinhoodChain.id || !walletClient || !publicClient) throw new Error("A current quote and Robinhood Chain wallet connection are required.");
      if (Date.now() - currentQuote.quotedAt >= quoteLifetime) throw new Error("This quote has expired. Close review and request a fresh quote.");
      if (!enoughAllowance) throw new Error("Token approval is still required. Confirm that transaction separately, then get a new quote.");
      if (!sellBalance.data || sellBalance.data.value < BigInt(currentQuote.sellAmount)) throw new Error("The connected wallet balance is lower than this swap amount.");
      const to = currentQuote.transaction.to as Address;
      const data = currentQuote.transaction.data as Hex;
      const value = BigInt(currentQuote.transaction.value);
      await publicClient.call({ account: account.address, to, data, value });
      const gas = await publicClient.estimateGas({ account: account.address, to, data, value });
      const gasPrice = await publicClient.getGasPrice();
      if (!nativeBalance.data || nativeBalance.data.value < value + gas * gasPrice) throw new Error("Not enough Robinhood ETH to cover the swap value and estimated network fee.");
      if (await walletClient.getChainId() !== robinhoodChain.id) throw new Error("Wallet network changed. Switch back to Robinhood Chain and review the quote again.");
      const txHash = await walletClient.sendTransaction({ account: account.address, chain: robinhoodChain, to, data, value, gas });
      submitted = true; setHash(txHash); setReceiptStatus("pending"); setReview(null);
      const receipt = await publicClient.waitForTransactionReceipt({ hash: txHash, confirmations: 1, timeout: 120_000 });
      setReceiptStatus(receipt.status === "success" ? "success" : "reverted");
      if (receipt.status === "success") void api.recordSwap({ hash: txHash, sellSymbol: sellAsset.symbol, buySymbol: buyAsset.symbol }).catch((error) => console.warn("Could not record confirmed swap for the admin report:", error));
      await Promise.all([nativeBalance.refetch(), sellBalance.refetch(), quote.refetch()]);
    } catch (error) { setLocalError(errorMessage(error)); if (!submitted) setReceiptStatus(null); }
    finally { setAction(null); }
  }

  function startReview() {
    setLocalError(null);
    if (slippageBps === null || quote.data?.slippageBps !== slippageBps) { setLocalError("Wait for a quote using the selected slippage before reviewing."); return; }
    if (!quote.data || !quoteFresh) { setLocalError("Wait for a current quote before reviewing."); return; }
    if (!balanceSufficient) { setLocalError("The connected wallet does not have enough of the selected sell asset."); return; }
    if (!isNativeSell && !spender) { setLocalError("The provider did not return an approval spender; this route cannot be used safely."); return; }
    setReview(quote.data);
    setReviewContext(currentReviewContext);
  }

  async function switchNetwork() {
    setLocalError(null);
    try { await switchChainAsync({ chainId: robinhoodChain.id }); }
    catch (error) {
      const code = typeof error === "object" && error !== null && "code" in error ? Number((error as { code?: unknown }).code) : undefined;
      if (code !== 4902) { setLocalError(errorMessage(error)); return; }
      try {
        const provider = await account.connector?.getProvider() as Eip1193Provider | undefined;
        if (!provider || typeof provider.request !== "function") throw new Error("This wallet cannot add Robinhood Chain automatically.");
        await provider.request({ method: "wallet_addEthereumChain", params: [{
          chainId: "0x1237", chainName: robinhoodChain.name, nativeCurrency: robinhoodChain.nativeCurrency,
          rpcUrls: robinhoodChain.rpcUrls.default.http, blockExplorerUrls: [robinhoodChain.blockExplorers.default.url],
        }] });
        await switchChainAsync({ chainId: robinhoodChain.id });
      } catch (addError) { setLocalError(errorMessage(addError)); }
    }
  }

  return <Card className={clsx("h-fit", stockMode && "stock-trade-panel", stockMode && embedded && "stock-embedded-ticket")}>
    {!(stockMode && embedded) && <CardTitle right={<span className="inline-flex items-center gap-1 rounded-full border border-line bg-surface-2 px-2 py-1 text-[10px] text-ink-3"><LockKeyhole size={10} /> Self-custody</span>}>{stockMode ? "Trade Stock" : "Trade on Robinhood"}</CardTitle>}
    <div className="space-y-3">
      <div className={clsx("grid grid-cols-2 rounded-xl border border-line bg-bg-2 p-1",stockMode && "stock-side-tabs")}>
        {(["buy", "sell"] as const).map((item) => <button key={item} type="button" aria-pressed={side === item} onClick={() => { setSide(item); setReview(null); setLocalError(null); }} className={clsx("rounded-lg py-2 text-[12px] font-medium capitalize transition", side === item ? stockMode ? item === "buy" ? "bg-up-dim text-up" : "bg-down-dim text-down" : "bg-surface-3 text-ink" : "text-ink-3 hover:text-ink-2")}>{item}</button>)}
      </div>

      {stockMode && <div className="space-y-3">
        <div className="flex items-center justify-between"><span className="text-[10px] text-ink-3">{side === "buy" ? "You pay" : "You sell"}</span><div className="flex items-center gap-1 rounded-lg border border-line p-0.5">{allowedQuoteAssets.map(asset => <button key={asset.address} type="button" onClick={() => { setQuoteAssetAddress(asset.address); setReview(null); setLocalError(null); setAmount(""); }} className={clsx("rounded-md px-2.5 py-1 text-[10px]", same(selectedQuote.address,asset.address) ? "bg-up-dim text-up" : "text-ink-3 hover:text-ink")}>{asset.symbol}</button>)}</div></div>
        <div className="stock-order-entry"><span className="stock-order-asset"><OptionIcon size={24} option={{value:sellAsset.address,label:sellAsset.name,imageUrl:sellAsset.imageUrl,assetIcon:sellAsset.assetIcon}} />{sellAsset.symbol}</span><input value={amount} onChange={event => { if (/^\d*\.?\d*$/.test(event.currentTarget.value)) { setAmount(event.currentTarget.value); setReview(null); setLocalError(null); } }} inputMode="decimal" placeholder="0.00" aria-label={`Amount in ${sellAsset.symbol}`} className="stock-amount-input embedded-control" /></div>
        <div className="stock-order-meta"><span>Available</span><span>{sellBalance.data ? `${Number(sellBalance.data.formatted).toLocaleString(undefined,{maximumFractionDigits:6})} ${sellAsset.symbol}` : connected ? "Loading..." : "Connect wallet"}</span></div>
        <div className="grid grid-cols-4 gap-2">{[25,50,75,100].map(percent => <button key={percent} type="button" disabled={!onRobinhood || !sellBalance.data || sellDecimals === undefined || sellDecimals < 0 || isNativeSell && stockGasPrice.data === undefined} onClick={() => { if (!sellBalance.data || sellDecimals === undefined) return; const value = percentageSpend(sellBalance.data.value,percent,stockGasReserve); setAmount(trimDecimal(formatUnits(value,sellDecimals))); setReview(null); setLocalError(null); }} aria-pressed={Boolean(sellBalance.data && sellAmount && BigInt(sellAmount) > 0n && BigInt(sellAmount) === percentageSpend(sellBalance.data.value,percent,stockGasReserve))} className="stock-percent rounded-full border border-line bg-bg-2 py-2 text-[11px] font-medium text-ink-2 transition hover:border-line-2 hover:text-up disabled:opacity-35">{percent===100?"Max":`${percent}%`}</button>)}</div>
        {isNativeSell && <p className="text-[9px] text-ink-3">{stockGasPrice.isError ? "Gas estimate unavailable. Balance shortcuts are temporarily disabled." : "ETH balance shortcuts leave an estimated gas reserve."}</p>}
        <div className="flex justify-center py-1"><ArrowDownUp size={14} className="text-ink-3" /></div>
        <p className="text-[10px] text-ink-3">Estimated receive</p><div className="stock-order-entry stock-order-output"><span className="stock-order-asset"><OptionIcon size={24} option={{value:buyAsset.address,label:buyAsset.name,imageUrl:buyAsset.imageUrl,assetIcon:buyAsset.assetIcon}} />{buyAsset.symbol}</span><span className="stock-order-value">{quote.data && buyDecimals !== undefined ? formatted(quote.data.buyAmount,buyDecimals,6) : "—"}</span></div>
      </div>}
      {!stockMode && <>
      <label className="block text-[11px] text-ink-3">{side === "buy" ? "Buy token" : "Sell token"}
        <div className="mt-1">
          <MopaoSelect label="Market token" value={tokenAddress} searchable onChange={(address) => {
            const next = markets.find((item) => same(item.baseToken.address, address));
            if (next) navigate(`/robinhood/pool/${encodeURIComponent(next.address)}`);
          }} options={markets.filter((item) => isAddress(item.baseToken.address) && !same(item.baseToken.address, ZERO_ADDRESS) && !item.baseToken.isTokenizedStock).filter((item, index, list) => list.findIndex((other) => same(other.baseToken.address, item.baseToken.address)) === index).map((item) => ({ value: item.baseToken.address, label: item.baseToken.name ?? item.baseToken.symbol ?? short(item.baseToken.address), symbol: item.baseToken.symbol ?? "TOKEN", detail: short(item.baseToken.address), imageUrl: item.baseToken.imageUrl }))} />
        </div>
        <span className="mt-1 block font-mono text-[9px] text-ink-3">{short(tokenAddress)} · contract on Robinhood Chain</span>
      </label>

      <div className="flex justify-center"><ArrowDownUp size={14} className="text-ink-3" /></div>
      <label className="block text-[11px] text-ink-3">Pay with
        <div className="mt-1"><MopaoSelect label="Pay with" value={selectedQuote?.address ?? NATIVE} onChange={(address) => { setQuoteAssetAddress(address); setReview(null); setLocalError(null); }} options={allowedQuoteAssets.map((asset) => ({ value: asset.address, label: asset.name, symbol: asset.symbol, tag: asset.native ? "Native" : undefined, detail: asset.native ? undefined : short(asset.address), imageUrl: asset.imageUrl, assetIcon: asset.assetIcon }))} /></div>
      </label>

      <label className="block text-[11px] text-ink-3">Amount ({sellAsset.symbol})
        <input value={amount} onChange={(event) => { setAmount(event.currentTarget.value); setReview(null); setLocalError(null); }} inputMode="decimal" placeholder="0.00" aria-label={`Amount in ${sellAsset.symbol}`} className="mt-1 w-full rounded-xl border border-line bg-bg-2 px-3 py-2.5 font-mono text-[14px] text-ink outline-none placeholder:text-ink-3 transition focus:border-line-2" />
      </label>
      <div className="flex items-center justify-between gap-2 text-[10px] text-ink-3"><span>Balance: {sellBalance.data ? `${Number(sellBalance.data.formatted).toLocaleString(undefined, { maximumFractionDigits: 6 })} ${sellAsset.symbol}` : sellBalance.isLoading ? "Loading…" : connected ? "Unavailable" : "Connect wallet"}</span><div className="flex gap-1">{[25, 50, 75, 100].map((value) => <button key={value} type="button" disabled={!sellBalance.data || sellDecimals === undefined || sellDecimals < 0 || !onRobinhood} onClick={() => { if (sellBalance.data && sellDecimals !== undefined) setAmount(amountFromBalance(sellBalance.data.value, sellDecimals, value)); }} className="rounded-md px-1.5 py-1 hover:bg-surface-3 hover:text-ink disabled:opacity-40">{value === 100 ? "Max" : `${value}%`}</button>)}</div></div>
      </>}
      {amountInputError && <div role="alert" className="text-[11px] text-down">{amountInputError}</div>}

      {!stockMode && <div className="space-y-2 rounded-xl border border-line bg-bg-2 px-3 py-2.5">
        <div className="flex items-center justify-between gap-3">
          <span className="text-[11px] text-ink-3">Slippage tolerance</span>
          <div className="flex items-center gap-2">
            {slippageMode === "manual"
              ? <MopaoSelect label="Manual slippage tolerance" compact value={String(manualSlippageBps)} onChange={(value) => { setManualSlippageBps(Number(value)); setReview(null); setLocalError(null); }} options={SLIPPAGE_OPTIONS.map((value) => ({ value: String(value), label: `${(value / 100).toFixed(2)}%` }))} />
              : <span className="min-w-[72px] text-right font-mono text-[11px] text-ink">{autoPending ? "Checking route…" : autoUnavailable ? "Unavailable" : slippageBps === null ? "—" : `${(slippageBps / 100).toFixed(2)}%`}</span>}
            <div className="flex rounded-lg border border-line bg-bg p-0.5" aria-label="Slippage mode">
              {(["manual", "auto"] as const).map((mode) => <button key={mode} type="button" aria-pressed={slippageMode === mode} onClick={() => { setSlippageMode(mode); setAutoSlippage(null); setReview(null); setLocalError(null); }} className={clsx("rounded-md px-2 py-1 text-[10px] capitalize transition", slippageMode === mode ? "bg-surface-3 text-ink" : "text-ink-3 hover:text-ink-2")}>{mode}</button>)}
            </div>
          </div>
        </div>
        {slippageMode === "auto" && <p className="text-[10px] leading-relaxed text-ink-3">Auto uses validated provider route complexity: 0.50% base, +0.25% per extra hop or split route, capped at 3.00%. It does not estimate volatility or price impact.</p>}
        {autoPending && slippageMode === "auto" && <p role="status" className="text-[10px] text-ink-3">Checking route metadata with a provisional 1.00% quote. Review stays unavailable until the final quote uses the calculated tolerance.</p>}
        {autoUnavailable && <p role="alert" className="text-[10px] leading-relaxed text-ink-3">The quote did not include reliable route metadata, so Auto cannot calculate a tolerance. Switch to Manual to continue.</p>}
      </div>

      }
      {stockMode && <div className="stock-slippage-row flex items-center justify-between py-2 text-[11px]"><span className="text-ink-3">Slippage</span><MopaoSelect label="Stock slippage" compact value={String(manualSlippageBps)} onChange={value=>{setManualSlippageBps(Number(value));setSlippageMode("manual");setReview(null);setLocalError(null);}} options={SLIPPAGE_OPTIONS.map(bps=>({value:String(bps),label:`${(bps/100).toFixed(2)}%`}))} /></div>}
      {!connected ? <div className="space-y-2">{detectedWallets.data?.length ? detectedWallets.data.map(({connector,label}) => <button key={connector.uid} type="button" disabled={connecting} onClick={() => { setLocalError(null); void connectAsync({ connector }).catch((error) => setLocalError(accountError(error))); }} className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-up px-3 py-2.5 text-[12px] font-semibold text-bg transition hover:bg-up/90 disabled:opacity-50">{connecting ? <LoaderCircle size={14} className="animate-spin" /> : <Wallet size={14} />} Connect {label}</button>) : <div className="rounded-xl border border-line bg-bg-2 px-3 py-3 text-[11px] text-ink-3"><p>{detectedWallets.isPending ? "Detecting wallet…" : "No browser wallet detected. Unlock your wallet extension and enable access to this site."}</p><button type="button" onClick={()=>{setLocalError(null);window.dispatchEvent(new Event("eip6963:requestProvider"));void detectedWallets.refetch();}} className="mt-3 rounded-full border border-line px-3 py-1.5 text-ink-2 hover:text-ink">Detect wallet</button></div>}</div>
        : !onRobinhood ? <div className="space-y-2 rounded-xl border border-down/25 bg-down/5 p-3"><div className="text-[11px] text-ink-2">Connected to chain {account.chainId ?? "unknown"}. Switch to Robinhood Chain before trading.</div><button type="button" disabled={switching} onClick={() => void switchNetwork()} className="w-full rounded-lg border border-line bg-surface-2 px-3 py-2 text-[11px] text-ink-2 hover:bg-surface-3">{switching ? "Switching…" : "Switch network"}</button></div>
          : status.error ? <div role="alert" className="rounded-xl border border-down/20 bg-down/5 px-3 py-2.5 text-[11px] text-down">Could not check swap provider availability. The market and wallet remain usable; retry after the API server is available.</div>
            : !status.data?.configured ? <div role="status" className="rounded-xl border border-line bg-bg-2 px-3 py-2.5 text-[11px] leading-relaxed text-ink-3">Live swaps are unavailable until <code className="text-ink-2">ZEROX_API_KEY</code> is configured on the API server. No API secret is sent to this browser.</div>
            : <>
              {quoteEnabled && <div className="space-y-2 rounded-xl border border-line bg-bg-2 p-3">
                <div className="flex items-center justify-between text-[11px] text-ink-3"><span>Estimated receive</span><span className="font-mono text-[12px] text-ink">{quote.data && buyDecimals !== undefined ? `${formatted(quote.data.buyAmount, buyDecimals)} ${buyAsset.symbol}` : quote.isFetching ? "Updating…" : "—"}</span></div>
                <div className="flex items-center justify-between text-[11px] text-ink-3"><span>Minimum received</span><span className="font-mono text-ink-2">{quote.data && buyDecimals !== undefined ? `${formatted(quote.data.minBuyAmount, buyDecimals)} ${buyAsset.symbol}` : "—"}</span></div>
                <div className="flex items-center justify-between text-[11px] text-ink-3"><span>Price impact</span><span className="font-mono text-ink-2">{quote.data?.estimatedPriceImpact === null || !quote.data ? "Not provided" : `${(quote.data.estimatedPriceImpact * 100).toFixed(2)}%`}</span></div>
                <div className="flex items-center justify-between text-[11px] text-ink-3"><span>Network fee</span><span className="font-mono text-ink-2">{feeWei === null ? "Wallet estimate at confirmation" : `≈ ${Number(formatEther(feeWei)).toPrecision(4)} ETH`}</span></div>
                {quote.data?.platformFee && <div className="flex items-center justify-between text-[11px] text-ink-3" title={`Fee recipient: ${quote.data.platformFee.recipient}`}><span>MOPAO fee · included</span><span>{(quote.data.platformFee.bps / 100).toFixed(2)}% · {side === "buy" ? sellAsset.symbol : buyAsset.symbol}</span></div>}
                {quote.data && <div className="flex items-center justify-between border-t border-line pt-2 text-[10px] text-ink-3"><span>Quote age</span><span>{quoteFresh ? "Current" : "Expired · refresh before review"}</span></div>}
              </div>}
              {quoteEnabled && !quote.data && quote.isFetching && <div className="rounded-xl border border-line bg-bg-2 px-3 py-2.5 text-[11px] text-ink-3"><LoaderCircle size={13} className="mr-2 inline animate-spin" />Requesting a live quote…</div>}
              {quote.error && <div role="alert" className="rounded-xl border border-down/20 bg-down/5 px-3 py-2.5 text-[11px] text-down">{quote.error.message}</div>}
              {autoUnavailable && <div className="rounded-xl border border-line bg-bg-2 px-3 py-2.5 text-[11px] text-ink-3">Auto is unavailable for this quote. Choose Manual slippage to request a quote.</div>}
              {!stockMode && !quoteEnabled && !autoUnavailable && status.data?.configured && <div className="rounded-xl border border-line bg-bg-2 px-3 py-2.5 text-[11px] text-ink-3">Choose a valid amount to request an executable quote.</div>}
              {approval === "unavailable" && !isNativeSell && quote.data && <div role="alert" className="text-[10.5px] text-down">Token allowance is unavailable from the Robinhood RPC, so approval is disabled until it can be read.</div>}
              <button data-stock-submit={stockMode || undefined} type="button" disabled={!quote.data || slippageBps === null || quote.data.slippageBps !== slippageBps || !quoteFresh || !balanceSufficient || Boolean(amountInputError) || Boolean(action) || approval === "unavailable"} onClick={startReview} className="flex w-full items-center justify-center gap-2 rounded-xl bg-up px-3 py-2.5 text-[12px] font-semibold text-bg transition hover:bg-up/90 disabled:cursor-not-allowed disabled:opacity-40">{(!stockMode || quote.data && balanceSufficient) && <Check size={14} />} {stockMode ? !sellAmount || BigInt(sellAmount)===0n ? "Enter Amount" : !balanceSufficient ? "Insufficient Balance" : quote.isFetching && !quote.data ? "Getting Quote…" : quote.error && !quote.data ? "Quote Unavailable" : !quoteFresh ? "Updating Quote…" : "Review Order" : enoughAllowance ? "Review swap" : "Review approval"}</button>
            </>}

      {activeReview && <div className="fixed inset-0 z-[100] flex items-end justify-center bg-black/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" role="presentation">
        <div className="scroll-thin max-h-[calc(100dvh-0.5rem)] w-full max-w-[26rem] overflow-y-auto rounded-t-2xl border border-line bg-surface p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:max-h-[calc(100dvh-2rem)] sm:rounded-2xl" role="dialog" aria-modal="true" aria-label="Review swap">
        <div className="mx-auto mb-3 h-1 w-9 rounded-full bg-line-2 sm:hidden" aria-hidden="true" />
        <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2"><div><div className="text-[12px] font-semibold text-ink">{side === "buy" ? "Review Purchase" : "Review Sale"}</div><div className="mt-0.5 text-[10px] text-ink-3">Review the amounts and confirm in your wallet.</div></div><span className={clsx("rounded-full border px-2 py-1 font-mono text-[9px]", reviewFresh ? "border-up/20 bg-up/10 text-up" : "border-down/20 bg-down/10 text-down")}>{Math.max(0, Math.ceil((quoteLifetime - (now - activeReview.quotedAt)) / 1000))}s</span></div>
        <div className="rounded-lg border border-line bg-bg/70 p-2.5">
          <div className="flex items-center justify-between gap-2"><span className="text-[10px] text-ink-3">{side === "buy" ? "You pay" : "You sell"}</span><span className="text-right font-mono text-[11px] font-medium text-ink">{formatted(activeReview.sellAmount, sellDecimals ?? 18)} <span className="text-ink-3">{sellAsset.symbol}</span></span></div>
          <div className="my-2 border-t border-line/70" />
          {activeReview.platformFee && <div className="flex items-center justify-between gap-2 text-[10px] text-ink-3" title={`Fee recipient: ${activeReview.platformFee.recipient}`}><span>MOPAO fee · included</span><span>{(activeReview.platformFee.bps / 100).toFixed(2)}% · {side === "buy" ? sellAsset.symbol : buyAsset.symbol}</span></div>}
          <div className="flex items-center justify-between gap-2"><span className="text-[10px] text-ink-3">Minimum received</span><span className="text-right font-mono text-[11px] font-semibold text-up">{formatted(activeReview.minBuyAmount, buyDecimals ?? 18)} <span className="text-up/70">{buyAsset.symbol}</span></span></div>
        </div>
        <div className="flex items-center justify-between gap-2 px-0.5 text-[10px] text-ink-3"><span>Slippage <span className="text-ink-2">{(activeReview.slippageBps / 100).toFixed(2)}% · {slippageMode}</span></span><span className="font-mono">{account.address ? short(account.address) : "Wallet disconnected"}</span></div>
        {activeReview.simulationIncomplete && <p role="status" className="px-0.5 text-[10px] leading-relaxed text-ink-3">MOPAO checks the transaction before requesting wallet confirmation.</p>}
        {!reviewFresh && <div role="status" className="text-[10px] text-down">Quote expired. Go back and refresh it.</div>}
        <div className="sticky bottom-0 flex gap-2 bg-surface pt-1"><button type="button" onClick={() => setReview(null)} className="flex-1 rounded-lg border border-line bg-surface-2 px-3 py-2.5 text-[11px] font-medium text-ink-2 transition hover:bg-surface-3">Back</button>
          {enoughAllowance ? <button type="button" disabled={Boolean(action) || !reviewFresh} onClick={() => void executeSwap()} className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-up px-3 py-2 text-[11px] font-semibold text-bg disabled:opacity-50">{action === "swap" ? <LoaderCircle size={13} className="animate-spin" /> : <Wallet size={13} />} Confirm in wallet</button>
            : <button type="button" disabled={Boolean(action) || !reviewFresh} onClick={() => void executeApproval()} className="flex flex-1 items-center justify-center gap-2 rounded-lg bg-up px-3 py-2 text-[11px] font-semibold text-bg disabled:opacity-50">{action === "approve" ? <LoaderCircle size={13} className="animate-spin" /> : <LockKeyhole size={13} />} {approval === "reset" ? "Reset allowance in wallet" : "Approve in wallet"}</button>}</div>
        </div>
      </div></div>}

      {localError && <div role="alert" className="rounded-xl border border-down/20 bg-down/5 px-3 py-2.5 text-[11px] text-down">{localError}</div>}
      {receiptStatus && hash && <div role="status" className="rounded-xl border border-line bg-bg-2 px-3 py-2.5 text-[11px] text-ink-2">
        <div className="flex items-center gap-2">{receiptStatus === "pending" ? <LoaderCircle size={13} className="animate-spin text-ink-3" /> : receiptStatus === "success" ? <Check size={13} className="text-up" /> : <ShieldAlert size={13} className="text-down" />}{receiptStatus === "pending" ? "Waiting for confirmation…" : receiptStatus === "success" ? "Transaction confirmed on Robinhood Chain." : "Transaction reverted on Robinhood Chain."}</div>
        <a href={`${robinhoodChain.blockExplorers.default.url}/tx/${hash}`} target="_blank" rel="noreferrer" className="mt-2 inline-flex items-center gap-1 font-mono text-[10px] text-ink-3 hover:text-ink-2">{short(hash)} · View transaction <ExternalLink size={10} /></a>
      </div>}
      {quote.isFetching && quote.data && <div className="text-right text-[9px] text-ink-3">Refreshing provider quote…</div>}
    </div>
  </Card>;
}

import { createPublicClient, erc20Abi, formatUnits, parseEventLogs, type Hash } from "viem";
import { robinhoodChain, robinhoodTransport } from "./wallet";

export type Deposit = { ok: true; amount: string } | { ok: false; reason: string };

const client = createPublicClient({ chain: robinhoodChain, transport: robinhoodTransport });

/** Reads a transaction on Robinhood Chain and reports how much of `token` it sent to `wallet`. */
export async function checkDeposit(hash: string, token: string, wallet: string): Promise<Deposit> {
  const receipt = await client.getTransactionReceipt({ hash: hash as Hash }).catch((error: Error) => {
    if (error.name === "TransactionReceiptNotFoundError") return null;
    throw error;
  });
  if (!receipt) return { ok: false, reason: "No such transaction on Robinhood Chain" };
  if (receipt.status !== "success") return { ok: false, reason: "That transaction failed" };
  const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
  const received = parseEventLogs({ abi: erc20Abi, eventName: "Transfer", logs: receipt.logs })
    .filter((log) => same(log.address, token) && same(log.args.to, wallet))
    .reduce((sum, log) => sum + log.args.value, 0n);
  if (received === 0n) return { ok: false, reason: "It did not send this token to your wallet" };
  const decimals = await client.readContract({ address: token as Hash, abi: erc20Abi, functionName: "decimals" });
  return { ok: true, amount: Number(formatUnits(received, decimals)).toLocaleString("en-US", { maximumFractionDigits: 2 }) };
}

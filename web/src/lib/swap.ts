export type ApprovalStep = "none" | "approve" | "reset" | "unavailable";
/** Balance shortcuts retain exact token precision and leave native gas untouched. */
export function percentageSpend(balance: bigint, percent: number, gasReserve = 0n): bigint {
  if (![25, 50, 75, 100].includes(percent) || balance <= 0n) return 0n;
  const available = balance > gasReserve ? balance - gasReserve : 0n;
  const requested = balance * BigInt(percent) / 100n;
  return requested < available ? requested : available;
}
export function approvalStep(isNative: boolean, currentAllowance: bigint | null, sellAmount: bigint): ApprovalStep {
  if (isNative || currentAllowance !== null && currentAllowance >= sellAmount) return "none";
  if (currentAllowance === null) return "unavailable";
  return currentAllowance > 0n ? "reset" : "approve";
}

/** Stock quantity in 18-decimal units. USDG balance/price use 6 decimals. */
export function limitQuantityFromBalance(balance: bigint, percent: number, side: "buy" | "sell", priceMicros: bigint, committed=0n): bigint {
 const available=balance>committed?balance-committed:0n;
 const budget=percentageSpend(available,percent);
 return side==="sell"?budget:priceMicros>0n?budget*10n**18n/priceMicros:0n;
}

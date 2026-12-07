import type { Connection, VersionedTransaction } from '@solana/web3.js';

/**
 * Simulate an unsigned Solana transaction before asking the wallet to sign.
 * Some RPC error responses for failed preflight lack `data`, which crashes the
 * SDK with "Cannot destructure property 'err' of 'data'"; simulating first
 * gives us the real reason and avoids signing a transaction that will fail.
 */
export async function assertSolanaSimulates(rpc: Connection, tx: VersionedTransaction) {
  let result;
  try {
    result = await rpc.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'processed' });
  } catch {
    return; // Simulation endpoint unavailable: let the normal send path report errors.
  }
  const err = result.value.err;
  if (!err) return;
  throw new Error(explainSolanaFailure(err, result.value.logs ?? []));
}

export function explainSolanaFailure(err: unknown, logs: string[]): string {
  // web3.js v3 (kit-based) returns bigint fields inside errors; JSON.stringify can't handle them natively.
  let raw = '';
  try { raw = JSON.stringify(err, (_k, v) => typeof v === 'bigint' ? Number(v) : v); } catch { raw = String(err); }
  const text = (raw + ' ' + logs.join(' ')).toLowerCase();
  if (text.includes('insufficientfundsforrent') || text.includes('insufficient lamports') || text.includes('insufficient funds') || text.includes('"custom":1}'))
    // Short like other terminals; the ~0.002 SOL token-account deposit is a Solana rule and is refunded when the account closes.
    return 'Insufficient SOL. Keep ~0.0021 SOL for fees.';
  if (text.includes('slippage') || text.includes('exceeds desired slippage') || text.includes('"custom":6001') || text.includes('"custom":6017') || text.includes('toolittlesolreceived') || text.includes('minimum'))
    return 'Slippage exceeded. Try again or raise slippage.';
  if (text.includes('blockhash'))
    return 'Quote expired. Try again.';
  const reason = logs.find(l => /error|failed/i.test(l));
  return 'Transaction would fail on Solana' + (reason ? `: ${reason.replace(/^Program log:\s*/i, '').slice(0, 140)}` : '.');
}

/** Turn the SDK's opaque preflight crash into a readable message. */
export function friendlySolanaError(e: unknown): string {
  const message = e instanceof Error ? e.message : String(e);
  if (/destructure property 'err'/i.test(message)) return 'Transaction rejected. Check your SOL balance and try again.';
  return message;
}

/** After a failed send, simulate the same transaction to report the real reason (no cost on the success path). */
export async function explainSendFailure(rpc: Connection, tx: VersionedTransaction, error: unknown): Promise<string> {
  try {
    const result = await rpc.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: 'processed' });
    if (result.value.err) {
      console.warn('[solana] simulation failed', result.value.err, result.value.logs);
      return explainSolanaFailure(result.value.err, result.value.logs ?? []);
    }
  } catch { /* fall through to the original error */ }
  return friendlySolanaError(error);
}

import type { Connection } from '@solana/web3.js';
import { explainSendFailure } from './solana-preflight';

export const TOKEN_PROGRAM = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA';
export const TOKEN_2022_PROGRAM = 'TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb';
export const WSOL_MINT = 'So11111111111111111111111111111111111111112';
const ACCOUNTS_PER_TX = 8;

export type TokenAccountInfo = {
  pubkey: string; mint: string; program: string;
  amount: bigint; decimals: number; uiAmount: number;
  lamports: number; blocked?: string;
};

/** Every SPL token account owned by the wallet (classic + Token-2022), with its rent deposit. Scanned server-side. */
export async function scanTokenAccounts(owner: string): Promise<TokenAccountInfo[]> {
  const response = await fetch(`/api/solana/token-accounts?owner=${encodeURIComponent(owner)}`);
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || 'Token account scan unavailable');
  return (body.accounts as any[]).filter(a => a.tokenAmount).map(a => {
    const withheld = (a.extensions as any[] | null)?.find(e => e.extension === 'transferFeeAmount')?.state?.withheldAmount;
    const blocked = withheld && Number(withheld) > 0 ? 'Token has withheld transfer fees'
      : a.state === 'frozen' ? 'Frozen by the token issuer'
      : a.closeAuthority && a.closeAuthority !== owner ? 'Close authority is not your wallet' : undefined;
    return { pubkey: a.pubkey, mint: a.mint, program: a.program, amount: BigInt(a.tokenAmount.amount), decimals: Number(a.tokenAmount.decimals),
      uiAmount: Number(a.tokenAmount.uiAmountString ?? a.tokenAmount.uiAmount ?? 0), lamports: Number(a.lamports), blocked };
  });
}

/**
 * Close the selected token accounts and return their rent to the owner.
 * Non-zero balances (except wSOL, which unwraps on close) are burned first — callers must confirm this with the user.
 */
export async function reclaimTokenAccounts(
  rpc: Connection, owner: string, accounts: TokenAccountInfo[],
  sign: (bytes: Uint8Array, quiet?: boolean) => Promise<Uint8Array>,
  onProgress: (done: number, total: number) => void,
): Promise<string[]> {
  const signatures: string[] = [];
  for (let i = 0; i < accounts.length; i += ACCOUNTS_PER_TX) {
    const batch = accounts.slice(i, i + ACCOUNTS_PER_TX);
    const tx = await buildReclaimTransaction(rpc, owner, batch);
    // quiet: Mopao's own Reclaim button is the confirmation (one-click terminal UX).
    const signed = await sign(tx.serialize(), true);
    const signature = await rpc.sendRawTransaction(signed, { skipPreflight: false, maxRetries: 2n as any })
      .catch(async (e: unknown) => { throw new Error(await explainSendFailure(rpc, tx, e)); });
    for (let attempt = 0; attempt < 40; attempt++) {
      const status = await rpc.getSignatureStatuses([signature]).then(r => r.value[0]).catch(() => null);
      if (status?.err) throw new Error('Reclaim transaction failed on Solana.');
      if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') break;
      await new Promise(resolve => setTimeout(resolve, 500));
    }
    signatures.push(signature);
    onProgress(Math.min(i + ACCOUNTS_PER_TX, accounts.length), accounts.length);
  }
  return signatures;
}

/** Unsigned v0 transaction that burns (if needed) and closes the given accounts. Exported for simulation tests. */
export async function buildReclaimTransaction(rpc: Connection, owner: string, accounts: TokenAccountInfo[]) {
  const { PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } = await import('@solana/web3.js');
  const ownerKey = new PublicKey(owner);
  const instructionsFor = (a: TokenAccountInfo) => {
    const program = new PublicKey(a.program), account = new PublicKey(a.pubkey);
    const list = [];
    if (a.amount > 0n && a.mint !== WSOL_MINT) {
      // BurnChecked (15): amount u64 LE + decimals u8.
      const data = new Uint8Array(10);
      data[0] = 15; new DataView(data.buffer).setBigUint64(1, a.amount, true); data[9] = a.decimals;
      list.push(new TransactionInstruction({ programId: program, data: data as any, keys: [
        { pubkey: account, isSigner: false, isWritable: true },
        { pubkey: new PublicKey(a.mint), isSigner: false, isWritable: true },
        { pubkey: ownerKey, isSigner: true, isWritable: false },
      ] }));
    }
    // CloseAccount (9): rent (and any wSOL) goes back to the owner.
    list.push(new TransactionInstruction({ programId: program, data: Uint8Array.from([9]) as any, keys: [
      { pubkey: account, isSigner: false, isWritable: true },
      { pubkey: ownerKey, isSigner: false, isWritable: true },
      { pubkey: ownerKey, isSigner: true, isWritable: false },
    ] }));
    return list;
  };

  const { blockhash } = await rpc.getLatestBlockhash('confirmed');
  const message = new TransactionMessage({ payerKey: ownerKey, recentBlockhash: blockhash, instructions: accounts.flatMap(instructionsFor) }).compileToV0Message();
  return new VersionedTransaction(message);
}

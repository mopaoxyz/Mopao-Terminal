// Owner-wide SPL token account scan for "Reclaim SOL".
// Public browser RPCs (PublicNode) block indexed owner queries, and mainnet-beta blocks browser origins,
// so the scan runs server-side against the official endpoint and is cached briefly.
const RPC = process.env.SOLANA_SCAN_RPC?.trim() || "https://api.mainnet-beta.solana.com";
const PROGRAMS = ["TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA", "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb"];
const SOL_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const cache = new Map<string, { at: number; data: Promise<unknown[]> }>();

export class AccountScanError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

async function rpc(method: string, params: unknown[]) {
  const response = await fetch(RPC, { method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  const body = await response.json().catch(() => null) as { result?: { value?: unknown[] }; error?: { message?: string } } | null;
  if (!response.ok || !body || body.error) throw new AccountScanError(body?.error?.message || "Solana RPC unavailable", 502);
  return body.result?.value ?? [];
}

export async function scanSolanaTokenAccounts(owner: string) {
  if (!SOL_ADDRESS.test(owner)) throw new AccountScanError("Invalid Solana address.");
  const hit = cache.get(owner);
  if (hit && Date.now() - hit.at < 20_000) return hit.data;
  const data = Promise.all(PROGRAMS.map(programId => rpc("getTokenAccountsByOwner", [owner, { programId }, { encoding: "jsonParsed", commitment: "confirmed" }])
    .then(list => (list as any[]).map(v => {
      const info = v.account?.data?.parsed?.info ?? {};
      return { pubkey: String(v.pubkey), program: programId, lamports: Number(v.account?.lamports ?? 0), mint: String(info.mint ?? ""), state: info.state ?? null,
        closeAuthority: info.closeAuthority ?? null, tokenAmount: info.tokenAmount ?? null, extensions: info.extensions ?? null };
    })))).then(lists => lists.flat());
  cache.set(owner, { at: Date.now(), data });
  data.catch(() => cache.delete(owner));
  if (cache.size > 500) cache.delete(cache.keys().next().value!);
  return data;
}

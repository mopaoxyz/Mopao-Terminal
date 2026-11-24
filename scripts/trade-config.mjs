export function tradeConfiguration(env = process.env) {
 const bps = Number(env.MOPAO_TRADE_FEE_BPS ?? 50);
 if (!Number.isInteger(bps) || bps < 0 || bps > 100) throw new Error('Invalid Mopao trading fee configuration');
 const bsc = env.MOPAO_BSC_FEE_RECIPIENT?.trim() || '';
 const solana = env.MOPAO_SOLANA_FEE_RECIPIENT?.trim() || '';
 return {
  feeBps: bps,
  feePercent: bps / 100,
  recipients: {
   bsc: /^0x[a-fA-F0-9]{40}$/.test(bsc) ? bsc : null,
   solana: /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(solana) ? solana : null,
  },
  executionEnabled: true,
 };
}

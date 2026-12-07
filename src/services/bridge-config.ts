const EVM_ADDRESS = /^0x[a-fA-F0-9]{40}$/;

export function bridgeConfiguration(env: NodeJS.ProcessEnv = process.env) {
  const feeBps = Number(env.MOPAO_BRIDGE_FEE_BPS ?? 30);
  if (!Number.isInteger(feeBps) || feeBps !== 30) throw new Error("Mopao Bridge fee must be 30 bps");
  const receiver = env.MOPAO_BSC_FEE_RECIPIENT?.trim() ?? "";
  return {
    feeBps,
    feePercent: feeBps / 100,
    relayConfigured: Boolean(env.RELAY_API_KEY?.trim()),
    evmFeeRecipientConfigured: EVM_ADDRESS.test(receiver),
    feeRecipient: EVM_ADDRESS.test(receiver) ? receiver : null,
    active: EVM_ADDRESS.test(receiver),
  };
}

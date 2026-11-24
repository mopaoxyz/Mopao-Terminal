import { test } from "node:test";
import assert from "node:assert/strict";
import { bridgeConfiguration } from "../src/services/bridge-config";

test("Bridge stays inactive without Relay key and uses existing Spot EVM fee receiver at 30 bps", () => {
  const config = bridgeConfiguration({
    MOPAO_TRADE_FEE_BPS: "50",
    MOPAO_BSC_FEE_RECIPIENT: "0x1111111111111111111111111111111111111111",
    MOPAO_SOLANA_FEE_RECIPIENT: "11111111111111111111111111111111",
    MOPAO_BRIDGE_FEE_BPS: "30",
  });
  assert.equal(config.feeBps, 30);
  assert.equal(config.feePercent, 0.3);
  assert.equal(config.feeRecipient, "0x1111111111111111111111111111111111111111");
  assert.equal(config.evmFeeRecipientConfigured, true);
  assert.equal(config.relayConfigured, false);
  assert.equal(config.active, false);
});

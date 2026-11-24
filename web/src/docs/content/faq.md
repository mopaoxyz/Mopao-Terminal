# FAQ

## Who holds the keys to my trading wallet?

Your trading wallets are embedded wallets created through Privy when you sign up. You can export the private key of each one from Portfolio with **Export Wallet** and import it into another wallet app.

## Is my Mopao wallet protected by Privy?

Yes. Mopao trading wallets are protected through Privy's embedded-wallet infrastructure. These wallets do not use seed phrases, so there is no seed phrase for Mopao to know or store. Mopao Terminal does not need or store your private key.

## Why is there no wallet popup when I trade?

The button in Mopao is the confirmation. Pressing **Buy**, **Sell**, **Bridge** or **Withdraw** signs and sends the transaction from your trading wallet straight away. Check the amount before you press it.

## Can I trade with the wallet I signed in with?

No. Trading always uses your Mopao trading wallets. To use funds from another wallet, send them to your Mopao address first. See [Deposit](/docs/deposit).

## Which networks can I trade on?

Solana, BNB Chain, Ethereum, Base and Robinhood Chain. Elysium is supported for deposits and bridging, not yet for trading.

## Why did my trade fail?

The most common causes are not enough native coin left for the network fee, a price that moved past your slippage, or a price impact above your max impact setting. The toast shows the reason. Raise slippage in your preset only if you accept a worse fill.

## Why does a token show "—" instead of a price?

Mopao has no reliable price for it. Unpriced tokens are left out of your balance total instead of being counted as zero or guessed.

## Why is my PnL missing for some days?

History on some networks takes time to index. Days that are not fully indexed are left out of the totals until the data is complete.

## Why can't I find a token in Spot?

Spot only lists tokens that meet the minimum liquidity, market cap and volume, and that pass the sell and transfer checks. Newer tokens live in Trenches. See [Risk Checks](/docs/risk-checks).

## Are limit orders available on every network?

No. Limit orders work on BNB Chain and Solana. Other networks have market orders only.

## What is Reclaim SOL?

Every token you hold on Solana uses a token account that locks a small rent deposit. After you sell out, the empty account keeps that deposit. **Reclaim SOL** in Portfolio closes empty accounts and returns the SOL to your wallet.

## Where can I get help?

Join the Mopao community on [Telegram](https://t.me/MopaoTerminal) or follow [@mopaoxyz](https://x.com/mopaoxyz) on X.

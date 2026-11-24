# Risk Checks

Mopao filters Spot markets before you see them. This page explains what the filters catch and, just as important, what they do not.

## Market Size

A new asset enters Spot only with at least:

| Metric | Minimum |
| --- | --- |
| Liquidity | $20K |
| Market cap | $25K |
| 24h volume | $1K |

## Sell and Transfer Checks

Mopao reads security data for each token and removes the ones that would trap you.

- **EVM networks**: tokens reported as honeypots, tokens you cannot sell in full, tokens with a sell tax of 99% or more, and tokens a data provider flags as high risk.
- **Solana**: non-transferable tokens, tokens whose accounts start frozen, and tokens with a transfer hook.

Stablecoins and wrapped tokens are hidden from the Spot list.

## What the Checks Do Not Cover

- They do not judge the team, the project or the price.
- They do not apply to Trenches, where tokens are minutes old. Use the Token Info panel there: dev holding, top 10 holders, snipers, insiders, bundlers and LP burned.
- Missing lock data does not mean liquidity is unlocked. It means no data was reported.

> Liquidity and volume filters do not guarantee a token is safe. Size every trade for the risk.

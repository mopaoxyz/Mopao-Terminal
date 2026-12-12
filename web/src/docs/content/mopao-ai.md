# Mopao AI

> Mopao AI is open to everyone. Holding $MOPAO raises your daily limits.

**Not just another AI chat.** A normal chatbot answers from memory. Mopao AI goes and reads the token first: market, holders, dev wallet and contract, then tells you what it found in one clean report.

It works inside Mopao Terminal on BNB Chain, Solana, Base, Ethereum and Robinhood Chain.

## Why It Is Different

- **Live data, not guesses.** Reports are built from current market and contract data.
- **It points out the problems.** Risky signs are listed for you, including on $MOPAO.
- **It says when it does not know.** A missing number is shown as unavailable, never made up.
- **It leads to action.** Open the token in Mopao straight from the answer.

## X-Ray a Token

Paste a contract address. That is the whole step.

| Section | What you get |
|---|---|
| Market | Price, market cap, liquidity, 24h volume, 1h and 24h change, buys and sells, pair age |
| Holders | Holder count, top 10 wallets, dev wallet |
| Contract | Buy and sell tax, honeypot, minting, freezing, blacklist and ownership checks |
| DEX Screener | Paid or unpaid |
| Watch out | Thin liquidity, concentrated holders, large dev bag, very new token, contract red flags |

Checks differ by chain, and some are not available for every token. Passing them does not guarantee a token is safe.

## Token Battle

Type "compare" with two or three contract addresses and see them side by side, with the warnings for each.

## Token Hunter

Skip the filter menus and say what you want:

- "find Robinhood tokens with at least 100 holders"
- "find Solana tokens with dev under 5% and liquidity above $10k"

Mopao AI turns your sentence into filters and searches the live Trenches feed.

## Portfolio Check-Up

Ask "check my portfolio". It reads the public addresses of your Mopao wallets and shows what you hold, what is concentrated in one token and what has thin or no liquidity. It cannot move your funds.

## Perps Analysis

Ask about any Perps (perpetual futures) market, such as BTC, ETH, SOL, a stock like NVDA or TSLA, or gold:

- "analyze BTC perps on the 1h chart"
- "analisa TSLA 15m"

Mopao AI reads the live candles of that market, then gives you a signal and the levels behind it:

| What | What you get |
|---|---|
| Signal | LONG, SHORT or WAIT, with one sentence why |
| Entry zone | The price range to enter in |
| Stop loss | Where the idea is wrong |
| Take profit 1 and 2 | Two targets measured from the entry |
| Suggested max leverage | Sized so a stop-out stays well away from liquidation, never above 10x |
| Invalidation | The move that cancels the setup |

It looks at trend (EMA 20 and 50), RSI, volatility (ATR), funding, open interest and the order book. Candle sizes are 5m, 15m, 1h, 4h and 1d, and any other size is rounded to the nearest one.

When the signal is **WAIT**, it says so and tells you what would change that. Not every chart is a trade.

For a LONG or SHORT, an order card appears under the answer with the side already chosen. Enter your amount, then confirm the order in the ticket. Nothing is sent until you do, and Mopao AI never places an order for you. With a market order, a ticked box also sets the stop loss and the take profit you chose (TP 1 or TP 2) on the whole position right after it fills. Read the message under the ticket: if it says they were **not** set, set them yourself under Positions. With a limit order, or when you already hold a position there, set them yourself.

The card also shows the levels on a chart. **Share setup** saves it as a picture, and **Alert me at the entry zone** notifies you when the price gets there, while Mopao is open in your browser. Manage alerts from **Alerts**, then **Price alerts**. You need a funded Perps account to confirm, see [Perps](https://mopao.xyz/docs/perps).

The levels are mechanical and conditional. They can be wrong, a leveraged position can lose all of its margin, and none of this is financial advice. A Perps question counts as one AI question in your daily limit.

## Your Mopao Guide

Fees, deposits, wallets, bridging, limit orders: ask in your own words, in English or Indonesian.

## Daily Limits

| Per day | Free | Hold 1M $MOPAO | Hold 5M+ $MOPAO |
|---|---|---|---|
| Scans | 10 | 50 | Unlimited |
| AI questions | 1 | 5 | 15 |

- A **scan** is one contract report or one portfolio check. A comparison counts as one scan.
- An **AI question** is a free-form question or a token search.
- Fixed answers, such as the official contract address, and failed requests are not counted.
- Limits reset every day at 00:00 UTC.
- Unlimited scans are for personal use and carry a fair-use cap of 1,000 a day. Automated or spam requests may be slowed down.

## How Holder Tiers Work

Holder tiers read your $MOPAO balance on Robinhood Chain.

- Sign in to your Mopao wallet. Once a day it signs a short text message for you in the background, with no popup.
- That message only proves the wallet is yours. It is **not a transaction**, costs no gas and cannot move funds.
- Mopao then reads your $MOPAO balance, which is checked again about once a minute, and sets your tier.
- Without a signed-in wallet, or with less than 1M $MOPAO, you are on the free tier.
- The page shows how many scans and questions you have left today.


## Buy With One Tap

Say what you want, such as "buy $10 of MOPAO". Mopao AI checks the token and shows a card with the order. Nothing is sent until you tap **Buy**.

## Auto Buy and Sell

Write a rule in plain words:

- "buy $10 of MOPAO when price below 0.00001"
- "sell 50% of MOPAO when price above 0.00003"

Tap **Create rule** on the card, then turn Auto buy on in the [Auto rules](https://app.mopao.xyz/auto) page.

- It is **off** until you turn it on.
- Rules run **only while Mopao is open** in your browser. Close the tab and nothing is sent.
- Buys stay inside your limits per order and per day, and a token needs a minimum liquidity.
- A sell rule sells the share of your position that you chose.
- A rule expires after 7 days, and you can have up to 10 active rules. Stop any rule at any time.
- Your wallet signs in your browser. Mopao never holds your key.

> The fill price can differ from your trigger, and a trade that goes out cannot be undone.

## Agent Roadmap

The goal is an agent that helps you act, not only read.

- **Watch and alert:** ask it to follow a token and tell you when price, liquidity or holders change.
- **Portfolio watch:** a heads-up when something you hold starts to look risky.
These are still **planned**.

## Conversations

Your conversations are saved on this device. Start a fresh one with **New conversation**. **Share** copies a link to the conversation.

> Mopao AI explains data. It can be wrong, and its answers are not financial advice. Check the token page before you trade.

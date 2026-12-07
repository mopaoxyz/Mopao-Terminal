<div align="center">

# Mopao Terminal

**Every new launch, served hot.**

A multichain trading terminal: find new tokens, check them, and trade them in one place.

[Open the app](https://app.mopao.xyz) | [Website](https://mopao.xyz) | [Docs](https://mopao.xyz/docs) | [X](https://x.com/mopaoxyz)

![Mopao Terminal](.github/assets/landing.png)

</div>

## Features

| Feature | What it does |
| --- | --- |
| Trenches | Live feed of new launchpad tokens, from launch to graduation |
| Spot | Charts, onchain trades, holders and risk checks, with market and limit orders |
| Stocks | Tokenized stocks and ETFs with charts and news |
| Bridge | Move native coins between networks |
| Portfolio | Balances, positions and PnL across networks |
| Mopao AI | Ask about a token or the market, answered from live data |

**Networks:** Solana, BNB Chain, Ethereum, Base, Robinhood Chain and Elysium.

When a number is not available, the app says so instead of showing zero or a guess.

![Tokenized stocks](.github/assets/stocks.png)

Tokenized stocks track share prices. They are not the shares themselves.

## Project layout

| Folder | Contents |
| --- | --- |
| `web/` | React and Vite app, phone and desktop layouts |
| `src/` | API and AI assistant (Hono), also run as a Cloudflare Worker |
| `scripts/` | Markets and Trenches data servers and the gateway in front of them |
| `shared/` | Chain definitions used by the app and the servers |
| `tests/` | Tests |

## Run it locally

Requires Node.js 22 or newer and your own API keys.

```bash
npm install
npm --prefix web install
cp .env.example .env
cp web/.env.example web/.env.local
```

Fill in the keys, then start the four servers listed in `start-local.cmd` (Windows can run that file directly). The web app opens on http://localhost:5181.

Type check the web app with `cd web && npx tsc -b`.

Never commit your `.env` files.

## $MOPAO

The only official contract is on Robinhood Chain:

```
0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096
```

The only official channel is [x.com/mopaoxyz](https://x.com/mopaoxyz). Anything else claiming to be Mopao is not us.

## Risk

Trading new tokens is very risky and you can lose everything. Risk checks reduce that risk but do not remove it. Nothing here is financial advice.

## License

Code: [GNU AGPL-3.0](LICENSE). If you run a modified version as a service, you must publish your changes.

The Mopao name, logo, mascot and artwork are not covered by that license. Do not use them for your own product or token. Third-party names and logos belong to their owners.

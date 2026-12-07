<div align="center">

<a href="https://app.mopao.xyz"><img src=".github/assets/banner.png" alt="Mopao Terminal: every new launch, served hot" width="100%"></a>

<p>
<a href="https://app.mopao.xyz"><img src="https://img.shields.io/badge/Launch_App-ee6a24?style=for-the-badge" alt="Launch App"></a>
<a href="https://mopao.xyz/docs"><img src="https://img.shields.io/badge/Docs-3d2316?style=for-the-badge" alt="Docs"></a>
<a href="https://mopao.xyz"><img src="https://img.shields.io/badge/Website-f59e57?style=for-the-badge" alt="Website"></a>
<a href="https://x.com/mopaoxyz"><img src="https://img.shields.io/badge/Follow-000000?style=for-the-badge&logo=x" alt="Follow on X"></a>
</p>

<p>
<img src="https://img.shields.io/badge/license-AGPL--3.0-ee6a24" alt="AGPL-3.0">
<img src="https://img.shields.io/badge/React-20232a?logo=react" alt="React">
<img src="https://img.shields.io/badge/TypeScript-3178c6?logo=typescript&logoColor=white" alt="TypeScript">
<img src="https://img.shields.io/badge/Vite-646cff?logo=vite&logoColor=white" alt="Vite">
<img src="https://img.shields.io/badge/Cloudflare_Workers-f38020?logo=cloudflare&logoColor=white" alt="Cloudflare Workers">
</p>

**Find new tokens, check them, and trade them in one place.**

<br>

<img src=".github/assets/landing.png" alt="mopao.xyz" width="92%">

</div>

## 🥟 What's inside

<table>
<tr>
<td width="33%" valign="top"><h3>🔥 Trenches</h3>Live feed of new launchpad tokens, from launch to graduation.</td>
<td width="33%" valign="top"><h3>📈 Spot</h3>Charts, onchain trades, holders and risk checks, with market and limit orders.</td>
<td width="33%" valign="top"><h3>🏛️ Stocks</h3>Tokenized stocks and ETFs with charts and news.</td>
</tr>
<tr>
<td valign="top"><h3>🌉 Bridge</h3>Move native coins between networks.</td>
<td valign="top"><h3>👜 Portfolio</h3>Balances, positions and PnL across networks.</td>
<td valign="top"><h3>🤖 Mopao AI</h3>Ask about a token or the market, answered from live data.</td>
</tr>
</table>

<div align="center">

**Solana | BNB Chain | Ethereum | Base | Robinhood Chain | Elysium**

</div>

> When a number is not available, the app says so instead of showing zero or a guess.

## 📊 Tokenized stocks

<div align="center"><img src=".github/assets/stocks.png" alt="Stocks board" width="92%"></div>

Tokenized stocks track share prices. They are not the shares themselves.

## ⚙️ How it fits together

```mermaid
flowchart LR
  U([Trader]) --> W["web: React app"]
  W --> A["src: API and AI (Cloudflare Worker)"]
  A --> G["scripts: data gateway"]
  G --> M["Markets server"]
  G --> T["Trenches server"]
  M --> D[("Chains and market data")]
  T --> D
```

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

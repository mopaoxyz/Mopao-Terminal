# Mopao Terminal

A multichain trading terminal for new tokens: live launches (Trenches), Spot markets, a cross-chain Bridge, Portfolio and an AI analyst, on BSC, Solana, Base, Ethereum and Robinhood Chain.

- `web/` React + Vite app (Light and Dark themes, phone and desktop layouts).
- `src/` API and AI analyst (Hono), also run as a Cloudflare Worker with a Durable Object (`src/worker.ts`).
- `scripts/` Markets and Trenches data servers, plus `data-gateway.mjs`, the single token-protected door used in production.
- `shared/` chain definitions shared by the app and the data servers.

## Local development

Requires Node.js 22 or newer. Create a local `.env` with the API keys you need (never commit it), then start the servers listed in `start-local.cmd`: API on 3100, Trenches on 3102, Markets on 3104 and the web app on 5181.

The web type check is `cd web && npx tsc -b`.

## Deployment

- App: Cloudflare Worker `mopao-app` (`wrangler.app.jsonc`), served at `app.mopao.xyz`. Build the web app, then `npx wrangler deploy -c wrangler.app.jsonc`.
- Data: Markets and Trenches in one container (`Dockerfile.data`) behind `scripts/data-gateway.mjs`. The Worker forwards `/api/markets` and `/api/trenches` to it with a shared token (`MOPAO_PROXY_TOKEN`); without the token the data service answers 401.
- Secrets live only in Cloudflare and the data host as encrypted variables. Nothing secret belongs in this repository.

## License

Code: GNU AGPL-3.0. If you run a modified version as a service, you must publish your changes.

The Mopao name, logo, mascot and artwork are not covered by that license. Do not use them for your own product or token. Third-party names and logos belong to their owners.

The only official $MOPAO contract is `0x66dc8c9951e98741eb3a3c1703184aa9c5cb4096` on Robinhood Chain. The only official channel is [x.com/mopaoxyz](https://x.com/mopaoxyz).

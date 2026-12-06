# xStock Premium Radar

**Tokenized US stocks trade on-chain 24/7. Wall Street doesn't.** xStock Premium
Radar tracks the live premium (or discount) of tokenized stocks (xStocks) against
their underlying US equities, and shows each token's on-chain footprint on Solana.

When the US market is open, the premium shows how on-chain demand prices a stock
versus the lit market in real time. When Wall Street closes — nights, weekends,
holidays — the underlying freezes at its last close while the token keeps trading,
so the premium becomes a live read on overnight news and on-chain sentiment.
The dashboard says so, out loud, with a banner whenever the market is closed.

For every tracked xStock (top 30 by market cap) it shows:

| Column | Source |
|---|---|
| Token price, 24h change, 24h volume, market cap | CoinGecko |
| Underlying stock price | Yahoo Finance |
| **Premium %** (token ÷ underlying − 1), sortable by absolute size | computed |
| Premium history sparkline (server snapshots every 5 minutes) | local |
| Circulating supply on Solana | Solana mainnet RPC |
| Top-20 holder concentration | Solana mainnet RPC |

Every number is labelled with its source, every feed shows its last-updated time,
and if an upstream fails the dashboard serves the last good data with a **stale**
badge — it never invents numbers.

## Install & run

Requires **Node.js 22+**. There are **no dependencies** — the server uses only
Node's built-in modules.

```bash
git clone <this repo>
cd xstock-premium-radar
node server.js          # or: npm start
```

Then open <http://localhost:8788>.

Configuration is entirely optional and read from the environment (copy
`.env.example` to `.env` if you want a reference — the app reads real
environment variables, not the file):

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `8788` | Port to listen on |
| `COINGECKO_API_KEY` | *(unset)* | Optional CoinGecko API key. The app works fully without it; a key only raises rate limits. |
| `COINGECKO_API_TIER` | `demo` | Tier of the key above: `demo` (Demo/free keys — public host, `x-cg-demo-api-key` header) or `pro` (Analyst/paid keys — `pro-api.coingecko.com`, `x-cg-pro-api-key` header). The Analyst key issued for this hackathon is a **pro**-tier key. |
| `SOLANA_RPC_URL` | `https://api.mainnet-beta.solana.com` | Solana JSON-RPC endpoint |
| `DATA_DIR` | `./data` | Where the mint cache and premium snapshots are stored |
| `SNAPSHOTS_PATH` | *(unset)* | Direct path to the snapshots JSON file; overrides `DATA_DIR` |

No API keys are required and none are committed to this repository.

## How CoinGecko API is used

CoinGecko is the **core data source** of this product — the xStock universe and
all token market data come from it:

- `GET /coins/markets?category=xstocks-ecosystem` — one batched call returns the
  whole tokenized-stock universe (~130 coins) with USD price, 24h change, 24h
  volume and market cap. The dashboard tracks the top 30 by market cap. The
  response is cached server-side for a full 120-second refresh cycle, so the
  public API is never polled per-coin or per-visitor.
- `GET /coins/{id}` — per-coin detail, fetched lazily and sparingly (top 20
  coins, one call at a time, results cached permanently on disk) to obtain each
  xStock's contract/platform addresses — including its **Solana mint address**,
  which keys all of the on-chain data below.

Both calls retry inside the refresh cycle on HTTP 429/5xx (waits of 15 s,
30 s, 60 s, honouring `Retry-After`) and every upstream failure is logged
with its status and URL — public-API throttling, which hits datacenter IPs
hardest, delays data but can never stall the pipeline or blank the page.

Underlying equity prices come from Yahoo Finance's public chart API
(`regularMarketPrice`: live during US hours, last close otherwise), which is the
reference leg of the premium calculation.

> Data powered by CoinGecko API — <https://www.coingecko.com>

## How Solana is used

Solana is where xStocks actually live and trade around the clock, so the radar
reads the chain directly (keyless public mainnet JSON-RPC, no intermediary API):

- Each xStock's **Solana mint address** (from CoinGecko's platform data) is
  queried with `getTokenSupply` to show how many tokens exist on Solana.
- `getTokenLargestAccounts` gives the **top-20 holder concentration** — how much
  of the on-chain supply sits in the 20 largest accounts. The public RPC
  rate-limits this method aggressively, so it is fetched best-effort with long
  caching; when the RPC throttles, the UI says "unavailable" rather than guessing.
- The mint address links out to Solscan from the detail view, so every on-chain
  number on the page can be verified independently.

## Architecture

```
server.js            zero-dependency HTTP server (static UI + /api/assets)
lib/config.js        env-driven configuration, ticker override map
lib/coingecko.js     markets list + per-coin detail (mint resolution)
lib/yahoo.js         underlying equity quotes + ticker derivation
lib/solana.js        mainnet JSON-RPC: token supply, largest accounts
lib/state.js         refresh cycles, caching, premium snapshots, payload builder
public/              vanilla HTML/CSS/JS dashboard (no build step)
data/                runtime caches: mints.json, snapshots.json (git-ignored)
seed/seed.json       committed cold-start snapshot of a real /api/assets payload
```

Cold start: a fresh deploy has no caches, so the seed snapshot is loaded as
the initial state **with its original timestamps** — the table renders real
numbers immediately, badged **stale**, until the first successful live fetch
replaces them. The page never renders empty.

Refresh cadence: prices every 120 s (one CoinGecko call + batched Yahoo calls),
Solana data every 10 min, premium snapshots every 5 min into `snapshots.json`
(7 days kept). Ticker derivation: `TSLAX → TSLA` (symbol minus the trailing X),
with an explicit override map for the exceptions — wrapped variants share their
base underlying, SK Hynix maps to `000660.KS` (KRW, so no USD premium is
computed), and private companies (SpaceX, Anthropic) are mapped to *no*
underlying at all: Yahoo has unrelated listings under their would-be tickers,
and showing a premium against the wrong company would be a fabricated number.

## Screenshots

| Dashboard | Asset detail |
|---|---|
| ![Dashboard](screenshots/dashboard.png) | ![Asset detail](screenshots/asset-detail.png) |

## License

MIT — see [LICENSE](LICENSE).

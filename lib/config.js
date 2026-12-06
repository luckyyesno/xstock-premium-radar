'use strict';

const path = require('node:path');

// Central configuration. Everything has a keyless default: the app must run
// with zero environment variables set.

// CoinGecko key tiers. A key is useless without knowing which API host and
// header it belongs to:
//   demo (Demo / free keys)  -> public host, `x-cg-demo-api-key` header
//   pro  (Analyst / paid)    -> pro host,    `x-cg-pro-api-key` header
// With no key at all the app stays keyless on the public host.
const coingeckoApiKey = process.env.COINGECKO_API_KEY || '';
const coingeckoTier = process.env.COINGECKO_API_TIER === 'pro' ? 'pro' : 'demo';
const coingeckoPro = Boolean(coingeckoApiKey) && coingeckoTier === 'pro';

module.exports = {
  port: Number(process.env.PORT || 8788),

  // Local data directory (mint cache + premium snapshots). Override with
  // DATA_DIR, or point SNAPSHOTS_PATH at one specific snapshots file —
  // useful on hosts where only some paths are writable.
  dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data'),
  snapshotsPath: process.env.SNAPSHOTS_PATH || null,

  // Optional CoinGecko API key + tier (see above). The Analyst key handed
  // out for the Long Tail hackathon is a pro-tier key: set
  // COINGECKO_API_TIER=pro alongside it and the app switches host + header
  // with no code change.
  coingeckoApiKey,
  coingeckoTier,
  coingeckoBase: coingeckoPro
    ? 'https://pro-api.coingecko.com/api/v3'
    : 'https://api.coingecko.com/api/v3',
  coingeckoCategory: 'xstocks-ecosystem',

  // Committed cold-start seed (a real /api/assets payload captured from a
  // live run). Loaded as the initial state so a fresh deploy never renders
  // an empty table; replaced by live data on the first successful fetch.
  seedPath: path.join(__dirname, '..', 'seed', 'seed.json'),

  // Solana JSON-RPC endpoint (keyless public cluster by default).
  solanaRpcUrl: process.env.SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com',

  // How many xStocks (by market cap) appear in the dashboard table, and for
  // how many of them we resolve the Solana mint + on-chain data.
  trackCount: 30,
  detailCount: 20,

  // Cache / refresh cadence (ms). CoinGecko public limits are tight, so the
  // markets list is one batched call per cycle, cached for a full cycle.
  priceRefreshMs: 120_000,
  solanaRefreshMs: 600_000,
  snapshotEveryMs: 300_000,
  snapshotKeep: 2016, // 7 days at 5-minute intervals

  // Underlying-ticker overrides, keyed by CoinGecko coin id.
  // Default derivation: symbol.toUpperCase() minus the trailing "X"
  // (TSLAX -> TSLA, NVDAX -> NVDA, SPYX -> SPY, QQQX -> QQQ, GLDX -> GLD).
  // `null` means "no public underlying exists — never fabricate one".
  tickerOverrides: {
    // SpaceX and Anthropic are private companies. Yahoo happens to have
    // unrelated listings under SPCX/ANT, so deriving a ticker would produce
    // a plausible-looking but fake premium. Explicitly none.
    'spacex-xstocks': null,
    'anthropic-xstock': null,
    // SK Hynix trades in Seoul; Yahoo carries it as 000660.KS in KRW.
    // We surface the price for reference but do not compute a USD premium.
    'sk-hynix-xstock': '000660.KS',
  },
};

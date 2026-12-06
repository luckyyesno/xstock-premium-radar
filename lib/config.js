'use strict';

const path = require('node:path');

// Central configuration. Everything has a keyless default: the app must run
// with zero environment variables set.

module.exports = {
  port: Number(process.env.PORT || 8788),

  // Local data directory (mint cache + premium snapshots). Override with
  // DATA_DIR, or point SNAPSHOTS_PATH at one specific snapshots file —
  // useful on hosts where only some paths are writable.
  dataDir: process.env.DATA_DIR || path.join(__dirname, '..', 'data'),
  snapshotsPath: process.env.SNAPSHOTS_PATH || null,

  // Optional CoinGecko demo/analyst key. When set it is sent as the
  // `x-cg-demo-api-key` header; when unset the public API is used as-is.
  coingeckoApiKey: process.env.COINGECKO_API_KEY || '',
  coingeckoBase: 'https://api.coingecko.com/api/v3',
  coingeckoCategory: 'xstocks-ecosystem',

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

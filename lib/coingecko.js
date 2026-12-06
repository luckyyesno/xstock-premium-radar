'use strict';

const config = require('./config');
const { fetchJson } = require('./http');

// CoinGecko is the CORE data source: the xStock universe, token prices,
// 24h change / volume / market cap, and (via per-coin detail) the Solana
// mint address of every xStock.

function headers() {
  const h = { accept: 'application/json' };
  if (config.coingeckoApiKey) h['x-cg-demo-api-key'] = config.coingeckoApiKey;
  return h;
}

// One batched call returns the whole tokenized-stock universe
// (category "xstocks-ecosystem", ~130 coins), ordered by market cap.
async function fetchMarkets() {
  const url =
    `${config.coingeckoBase}/coins/markets?vs_currency=usd` +
    `&category=${encodeURIComponent(config.coingeckoCategory)}` +
    `&order=market_cap_desc&per_page=250&page=1`;
  const rows = await fetchJson(url, { headers: headers() });
  if (!Array.isArray(rows)) throw new Error('CoinGecko markets: unexpected payload');
  return rows.map((r) => ({
    id: r.id,
    symbol: (r.symbol || '').toUpperCase(),
    name: r.name,
    image: r.image,
    tokenPrice: r.current_price,
    change24hPct: r.price_change_percentage_24h,
    volume24h: r.total_volume,
    marketCap: r.market_cap,
  }));
}

// Per-coin detail is rate-limited, so callers fetch it lazily (top N only)
// and cache the result on disk. Returns the Solana mint address or null.
async function fetchSolanaMint(coinId) {
  const url =
    `${config.coingeckoBase}/coins/${encodeURIComponent(coinId)}` +
    `?localization=false&tickers=false&market_data=false` +
    `&community_data=false&developer_data=false`;
  const detail = await fetchJson(url, { headers: headers(), retries: 2 });
  const mint = detail && detail.platforms && detail.platforms.solana;
  return typeof mint === 'string' && mint.length > 0 ? mint : null;
}

module.exports = { fetchMarkets, fetchSolanaMint };

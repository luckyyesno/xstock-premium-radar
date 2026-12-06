'use strict';

const fs = require('node:fs');
const path = require('node:path');
const config = require('./config');
const coingecko = require('./coingecko');
const yahoo = require('./yahoo');
const solana = require('./solana');
const { sleep } = require('./http');

const DATA_DIR = config.dataDir;
const MINTS_FILE = path.join(DATA_DIR, 'mints.json');
const SNAPSHOTS_FILE = config.snapshotsPath || path.join(DATA_DIR, 'snapshots.json');

// ---------------------------------------------------------------------------
// Persistent caches (mint addresses and premium snapshots survive restarts,
// so a restart never hammers the rate-limited upstreams).
// ---------------------------------------------------------------------------

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function saveJson(file, value) {
  // Persistence is a cache, never a hard dependency: if the host's
  // filesystem is read-only, keep serving from memory and say so once.
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(value));
  } catch (err) {
    console.error(`[state] could not persist ${file}: ${err.message}`);
  }
}

const state = {
  markets: [], // latest CoinGecko markets rows (whole universe)
  marketsAt: null,
  mints: loadJson(MINTS_FILE, {}), // coinId -> solana mint | null
  underlyings: new Map(), // ticker -> last good Yahoo quote
  underlyingErrors: new Map(), // ticker -> last error message
  solana: new Map(), // mint -> { supply, rawAmount, supplyAt, top20SharePct, holdersAt }
  snapshots: loadJson(SNAPSHOTS_FILE, []), // [{ ts, p: { coinId: premiumPct } }]
  sources: {
    coingecko: { lastOk: null, lastError: null },
    yahoo: { lastOk: null, lastError: null },
    solana: { lastOk: null, lastError: null },
  },
};

function markOk(source) {
  state.sources[source].lastOk = new Date().toISOString();
  state.sources[source].lastError = null;
}
function markErr(source, err) {
  state.sources[source].lastError = String(err && err.message ? err.message : err);
}

// ---------------------------------------------------------------------------
// US market hours: regular session 09:30–16:00 America/New_York, Mon–Fri.
// (Exchange holidays are not modelled; the label says "regular hours".)
// ---------------------------------------------------------------------------

function marketStatus(now = new Date()) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const get = (t) => parts.find((p) => p.type === t).value;
  const weekday = get('weekday');
  const minutes = Number(get('hour')) * 60 + Number(get('minute'));
  const isWeekday = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'].includes(weekday);
  const open = isWeekday && minutes >= 9 * 60 + 30 && minutes < 16 * 60;
  return { open, nyTime: `${weekday} ${get('hour')}:${get('minute')} ET` };
}

// ---------------------------------------------------------------------------
// Refresh cycles
// ---------------------------------------------------------------------------

function trackedAssets() {
  return state.markets.slice(0, config.trackCount);
}

async function refreshPrices() {
  try {
    const markets = await coingecko.fetchMarkets();
    state.markets = markets;
    state.marketsAt = new Date().toISOString();
    markOk('coingecko');
  } catch (err) {
    markErr('coingecko', err);
    return; // keep last good markets; dashboard shows them as stale
  }

  // Yahoo quotes for every tracked asset that has an underlying ticker.
  const tickers = new Map(); // ticker -> true (dedupe: SPYX and WSPYX share SPY)
  for (const coin of trackedAssets()) {
    const t = yahoo.deriveTicker(coin);
    if (t) tickers.set(t, true);
  }
  const list = [...tickers.keys()];
  let anyOk = false;
  for (let i = 0; i < list.length; i += 4) {
    await Promise.all(
      list.slice(i, i + 4).map(async (ticker) => {
        try {
          const quote = await yahoo.fetchUnderlying(ticker);
          state.underlyings.set(ticker, quote);
          state.underlyingErrors.delete(ticker);
          anyOk = true;
        } catch (err) {
          state.underlyingErrors.set(ticker, String(err.message || err));
        }
      }),
    );
  }
  if (anyOk) markOk('yahoo');
  else if (list.length) markErr('yahoo', new Error(state.underlyingErrors.values().next().value));
}

// Resolve Solana mint addresses for the top-N coins, one CoinGecko detail
// call at a time with wide spacing (public rate limits), persisted to disk.
let mintLoopRunning = false;
async function resolveMints() {
  if (mintLoopRunning) return;
  mintLoopRunning = true;
  try {
    const targets = state.markets
      .slice(0, config.detailCount)
      .filter((c) => !(c.id in state.mints));
    for (const coin of targets) {
      try {
        state.mints[coin.id] = await coingecko.fetchSolanaMint(coin.id);
      } catch (err) {
        // Leave unresolved and retry on a later pass; do not cache failures.
        console.error(`[mints] ${coin.id}: ${err.message}`);
        await sleep(10_000);
        continue;
      }
      saveJson(MINTS_FILE, state.mints);
      await sleep(6_500);
    }
  } finally {
    mintLoopRunning = false;
  }
}

async function refreshSolana() {
  const targets = state.markets
    .slice(0, config.detailCount)
    .map((c) => ({ coin: c, mint: state.mints[c.id] }))
    .filter((x) => x.mint);
  let anyOk = false;
  for (const { mint } of targets) {
    const prev = state.solana.get(mint) || {};
    try {
      const s = await solana.fetchTokenSupply(mint);
      prev.supply = s.supply;
      prev.rawAmount = s.rawAmount;
      prev.supplyAt = new Date().toISOString();
      anyOk = true;
    } catch (err) {
      markErr('solana', err);
    }
    // Holder concentration is best-effort: the public RPC throttles
    // getTokenLargestAccounts hard, so only retry it every few hours and
    // keep the last good value in between.
    const holdersStale =
      !prev.holdersAt || Date.now() - Date.parse(prev.holdersAt) > 6 * 3600_000;
    if (prev.rawAmount && holdersStale) {
      try {
        prev.top20SharePct = await solana.fetchTop20SharePct(mint, prev.rawAmount);
        prev.holdersAt = new Date().toISOString();
        prev.holdersError = null;
        anyOk = true;
      } catch (err) {
        prev.holdersError = String(err.message || err);
      }
    }
    state.solana.set(mint, prev);
    await sleep(800);
  }
  if (anyOk) markOk('solana');
}

function computePremium(coin) {
  const ticker = yahoo.deriveTicker(coin);
  if (!ticker) return { premiumPct: null, underlying: null, note: 'private' };
  const quote = state.underlyings.get(ticker);
  if (!quote) {
    return {
      premiumPct: null,
      underlying: null,
      note: state.underlyingErrors.has(ticker) ? 'error' : 'loading',
      ticker,
    };
  }
  if (quote.currency !== 'USD') {
    return { premiumPct: null, underlying: quote, note: 'non-usd', ticker };
  }
  const premiumPct = (coin.tokenPrice / quote.price - 1) * 100;
  return { premiumPct, underlying: quote, note: null, ticker };
}

function takeSnapshot() {
  const p = {};
  for (const coin of trackedAssets()) {
    const { premiumPct } = computePremium(coin);
    if (premiumPct != null && Number.isFinite(premiumPct)) p[coin.id] = premiumPct;
  }
  if (!Object.keys(p).length) return;
  state.snapshots.push({ ts: new Date().toISOString(), p });
  if (state.snapshots.length > config.snapshotKeep) {
    state.snapshots = state.snapshots.slice(-config.snapshotKeep);
  }
  saveJson(SNAPSHOTS_FILE, state.snapshots);
}

// ---------------------------------------------------------------------------
// API payload
// ---------------------------------------------------------------------------

const NOTES = {
  private: 'Private company — no public underlying exists, so no premium is shown.',
  'non-usd': 'Underlying trades in a non-USD currency; premium against the USD token price is not computed.',
  error: 'Underlying quote unavailable right now (Yahoo Finance error).',
  loading: 'Underlying quote is still loading.',
};

function sourceHealth(source, staleAfterMs) {
  const s = state.sources[source];
  const stale = !s.lastOk || Date.now() - Date.parse(s.lastOk) > staleAfterMs;
  return { lastOk: s.lastOk, lastError: s.lastError, stale };
}

function buildPayload() {
  const assets = trackedAssets().map((coin) => {
    const { premiumPct, underlying, note, ticker } = computePremium(coin);
    const mint = state.mints[coin.id] || null;
    const sol = mint ? state.solana.get(mint) : null;
    const history = state.snapshots
      .filter((s) => coin.id in s.p)
      .slice(-288)
      .map((s) => ({ ts: s.ts, premiumPct: s.p[coin.id] }));
    return {
      id: coin.id,
      name: coin.name,
      symbol: coin.symbol,
      image: coin.image,
      tokenPrice: coin.tokenPrice,
      change24hPct: coin.change24hPct,
      volume24h: coin.volume24h,
      marketCap: coin.marketCap,
      underlyingTicker: ticker || null,
      underlying: underlying
        ? {
            ticker: underlying.ticker,
            price: underlying.price,
            currency: underlying.currency,
            asOf: underlying.asOf,
          }
        : null,
      underlyingNote: note ? NOTES[note] : null,
      premiumPct,
      solana: mint
        ? {
            mint,
            supply: sol ? sol.supply ?? null : null,
            supplyAt: sol ? sol.supplyAt ?? null : null,
            top20SharePct: sol ? sol.top20SharePct ?? null : null,
            holdersAt: sol ? sol.holdersAt ?? null : null,
            holdersError: sol ? sol.holdersError ?? null : null,
          }
        : null,
      history,
    };
  });

  return {
    generatedAt: new Date().toISOString(),
    market: marketStatus(),
    pricesAsOf: state.marketsAt,
    sources: {
      coingecko: sourceHealth('coingecko', 5 * 60_000),
      yahoo: sourceHealth('yahoo', 10 * 60_000),
      solana: sourceHealth('solana', 30 * 60_000),
    },
    assets,
  };
}

// ---------------------------------------------------------------------------
// Boot + timers
// ---------------------------------------------------------------------------

let started = false;
async function start() {
  if (started) return;
  started = true;
  await refreshPrices();
  takeSnapshot();
  resolveMints().then(() => refreshSolana());
  setInterval(async () => {
    await refreshPrices();
    resolveMints();
  }, config.priceRefreshMs);
  setInterval(refreshSolana, config.solanaRefreshMs);
  setInterval(takeSnapshot, config.snapshotEveryMs);
}

module.exports = { start, buildPayload, marketStatus };

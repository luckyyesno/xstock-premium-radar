'use strict';

// Small JSON-over-HTTP helper built on the global fetch (Node >= 18).
// Retries transient failures (429 / 5xx / network) with backoff so a single
// rate-limit response never surfaces as an empty dashboard.

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, { headers = {}, timeoutMs = 20_000, retries = 3 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { headers, signal: ctrl.signal });
      clearTimeout(timer);
      if (res.status === 429 || res.status >= 500) {
        const err = new Error(`HTTP ${res.status} for ${url}`);
        err.status = res.status;
        throw err;
      }
      if (!res.ok) {
        const err = new Error(`HTTP ${res.status} for ${url}`);
        err.status = res.status;
        err.permanent = res.status >= 400 && res.status < 500;
        throw err;
      }
      return await res.json();
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if (err.permanent || attempt === retries) break;
      await sleep(Math.min(30_000, 2_000 * 2 ** attempt) + Math.random() * 500);
    }
  }
  throw lastErr;
}

module.exports = { fetchJson, sleep };

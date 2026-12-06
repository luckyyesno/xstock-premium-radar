'use strict';

// Dashboard logic: polls /api/assets, renders the sortable table, expands a
// detail row (premium-history sparkline + Solana details) on click.

const state = {
  payload: null,
  sortKey: 'premium',
  sortDir: -1, // for premium: by absolute value, descending
  expanded: null,
};

const fmtUsd = (n, digits = 2) =>
  n == null
    ? '—'
    : '$' + n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const fmtBig = (n) =>
  n == null
    ? '—'
    : n.toLocaleString('en-US', { maximumFractionDigits: 0 });
const fmtPct = (n, signed = true) =>
  n == null ? '—' : (signed && n > 0 ? '+' : '') + n.toFixed(2) + '%';
const fmtTime = (iso) =>
  iso ? new Date(iso).toLocaleTimeString('en-GB') : '—';

function sortValue(a, key) {
  switch (key) {
    case 'name': return a.name.toLowerCase();
    case 'tokenPrice': return a.tokenPrice;
    case 'underlyingPrice': return a.underlying ? a.underlying.price : null;
    case 'premium': return a.premiumPct == null ? null : Math.abs(a.premiumPct);
    case 'change24hPct': return a.change24hPct;
    case 'volume24h': return a.volume24h;
    case 'marketCap': return a.marketCap;
    case 'supply': return a.solana ? a.solana.supply : null;
    case 'top20': return a.solana ? a.solana.top20SharePct : null;
    default: return null;
  }
}

function sortedAssets() {
  const rows = [...state.payload.assets];
  const { sortKey, sortDir } = state;
  rows.sort((x, y) => {
    const vx = sortValue(x, sortKey);
    const vy = sortValue(y, sortKey);
    if (vx == null && vy == null) return 0;
    if (vx == null) return 1; // nulls last regardless of direction
    if (vy == null) return -1;
    if (vx < vy) return -1 * sortDir;
    if (vx > vy) return 1 * sortDir;
    return 0;
  });
  return rows;
}

function sparklineSvg(history) {
  if (!history || history.length < 2) {
    return '<div class="spark-empty">Premium history is still collecting — the server snapshots every 5 minutes. Check back shortly.</div>';
  }
  const w = 560, h = 90, pad = 6;
  const values = history.map((p) => p.premiumPct);
  let min = Math.min(...values, 0);
  let max = Math.max(...values, 0);
  if (max - min < 0.1) { max += 0.05; min -= 0.05; }
  const x = (i) => pad + (i / (history.length - 1)) * (w - 2 * pad);
  const y = (v) => h - pad - ((v - min) / (max - min)) * (h - 2 * pad);
  const pts = history.map((p, i) => `${x(i).toFixed(1)},${y(p.premiumPct).toFixed(1)}`).join(' ');
  const zeroY = y(0).toFixed(1);
  const last = values[values.length - 1];
  return `
    <svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img"
         aria-label="Premium history, last value ${last.toFixed(2)} percent">
      <line x1="${pad}" y1="${zeroY}" x2="${w - pad}" y2="${zeroY}" class="spark-zero"/>
      <polyline points="${pts}" class="spark-line"/>
    </svg>
    <div class="spark-scale"><span>${fmtPct(max, false)}</span><span>0%</span><span>${fmtPct(min, false)}</span></div>`;
}

function detailRow(a) {
  const sol = a.solana;
  const solBlock = sol
    ? `<div class="detail-col">
         <h4>On Solana <span class="src">Solana RPC</span></h4>
         <div>Mint: <a href="https://solscan.io/token/${sol.mint}" target="_blank" rel="noopener"><code>${sol.mint}</code></a></div>
         <div>Supply: <strong>${sol.supply == null ? '—' : fmtBig(sol.supply) + ' ' + a.symbol}</strong>
           ${sol.supplyAt ? `<span class="dim">as of ${fmtTime(sol.supplyAt)}</span>` : ''}</div>
         <div>Top-20 holder share: <strong>${sol.top20SharePct == null ? 'unavailable' : sol.top20SharePct.toFixed(2) + '%'}</strong>
           ${sol.holdersAt ? `<span class="dim">as of ${fmtTime(sol.holdersAt)}</span>` : ''}
           ${sol.top20SharePct == null ? '<span class="dim">(public RPC rate-limits this call; the server retries in the background)</span>' : ''}</div>
       </div>`
    : `<div class="detail-col"><h4>On Solana</h4><div class="dim">No Solana mint shown for this asset — either CoinGecko lists none for it, or it is still being resolved.</div></div>`;
  const premBlock = `
    <div class="detail-col wide">
      <h4>Premium history <span class="src">server snapshots · 5 min</span></h4>
      ${sparklineSvg(a.history)}
      ${a.underlyingNote ? `<div class="note">ℹ️ ${a.underlyingNote}</div>` : ''}
      ${a.underlying ? `<div class="dim">Underlying ${a.underlying.ticker}: ${fmtUsd(a.underlying.price)} (${a.underlying.currency}), quote time ${new Date(a.underlying.asOf).toLocaleString('en-GB')}</div>` : ''}
    </div>`;
  return `<tr class="detail"><td colspan="9"><div class="detail-grid">${premBlock}${solBlock}</div></td></tr>`;
}

function render() {
  const p = state.payload;
  if (!p) return;

  // Market pill + closed banner
  const pill = document.getElementById('market-pill');
  pill.textContent = p.market.open
    ? `● US market OPEN (${p.market.nyTime})`
    : `● US market CLOSED (${p.market.nyTime})`;
  pill.className = 'pill ' + (p.market.open ? 'open' : 'closed');
  document.getElementById('closed-banner').classList.toggle('hidden', p.market.open);

  // Meta row: freshness + per-source health
  const src = (label, h) =>
    `<span class="health ${h.stale ? 'stale' : 'ok'}">${label}: ${h.stale ? 'stale' : 'live'} · ${fmtTime(h.lastOk)}</span>`;
  document.getElementById('updated').textContent =
    `Prices as of ${fmtTime(p.pricesAsOf)} · refreshed ${fmtTime(p.generatedAt)}`;
  document.getElementById('source-health').innerHTML =
    src('CoinGecko', p.sources.coingecko) + src('Yahoo', p.sources.yahoo) + src('Solana RPC', p.sources.solana);

  const tbody = document.getElementById('rows');
  const html = [];
  for (const a of sortedAssets()) {
    const premClass = a.premiumPct == null ? '' : a.premiumPct >= 0 ? 'pos' : 'neg';
    const chgClass = a.change24hPct == null ? '' : a.change24hPct >= 0 ? 'pos' : 'neg';
    const staleBadge = (h) => (h && h.stale ? ' <span class="badge">stale</span>' : '');
    html.push(`
      <tr class="asset" data-id="${a.id}">
        <td><span class="asset-name"><img src="${a.image}" alt="" width="20" height="20" loading="lazy"
              onerror="this.style.display='none'"><span>${a.name}<br><span class="dim">${a.symbol}${a.underlyingTicker ? ' · ' + a.underlyingTicker : ''}</span></span></span></td>
        <td class="num">${fmtUsd(a.tokenPrice)}${staleBadge(p.sources.coingecko)}</td>
        <td class="num">${a.underlying ? fmtUsd(a.underlying.price) + (a.underlying.currency !== 'USD' ? ` <span class="dim">${a.underlying.currency}</span>` : '') : '<span class="dim">n/a</span>'}</td>
        <td class="num premium ${premClass}">${fmtPct(a.premiumPct)}</td>
        <td class="num ${chgClass}">${fmtPct(a.change24hPct)}</td>
        <td class="num">${fmtUsd(a.volume24h, 0)}</td>
        <td class="num">${fmtUsd(a.marketCap, 0)}</td>
        <td class="num">${a.solana && a.solana.supply != null ? fmtBig(a.solana.supply) : '<span class="dim">…</span>'}</td>
        <td class="num">${a.solana && a.solana.top20SharePct != null ? a.solana.top20SharePct.toFixed(1) + '%' : '<span class="dim">n/a</span>'}</td>
      </tr>`);
    if (state.expanded === a.id) html.push(detailRow(a));
  }
  tbody.innerHTML = html.join('');

  tbody.querySelectorAll('tr.asset').forEach((tr) => {
    tr.addEventListener('click', () => {
      const id = tr.dataset.id;
      state.expanded = state.expanded === id ? null : id;
      render();
    });
  });
}

async function poll() {
  try {
    const res = await fetch('/api/assets');
    state.payload = await res.json();
    render();
  } catch (err) {
    document.getElementById('updated').textContent = 'Server unreachable — retrying…';
  }
}

document.querySelectorAll('th[data-sort]').forEach((th) => {
  th.addEventListener('click', () => {
    const key = th.dataset.sort;
    if (state.sortKey === key) state.sortDir *= -1;
    else { state.sortKey = key; state.sortDir = key === 'name' ? 1 : -1; }
    document.querySelectorAll('th').forEach((h) => h.classList.remove('sorted'));
    th.classList.add('sorted');
    render();
  });
});

poll();
setInterval(poll, 60_000);

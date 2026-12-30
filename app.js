// ... existing code ...
import { firebaseConfig } from './firebase-config.js';
// ... existing code ...
function saveLocal() {
  localStorage.setItem(KEY, JSON.stringify(trades));
}

// Exact ICICI Direct & NSE charges formula (matches P&L statement without manual adjustments)
function charges(type, q, p, isSell = false) {
  if (q <= 0 || p <= 0) return 0;

  const turnover = q * p;

  if (type === 'Delivery') {
    const brokerage = Math.max(0.0029 * turnover, 0.1 * q);
    const stt = 0.001 * turnover;
    const exchange = 0.0000307 * turnover;
    const sebi = 0.000001 * turnover;
    const gst = 0.18 * (brokerage + exchange + sebi);
    const stamp = isSell ? 0 : 0.00015 * turnover;

    return brokerage + stt + exchange + sebi + gst + stamp;
  }

  // Intraday: STT only on Sell (0.025%), Stamp Duty only on Buy (0.003%), plus SEBI charges
  const brokerage = 0.00029 * turnover;
  const exchange = 0.0000307 * turnover;
  const sebi = 0.000001 * turnover;
  const gst = 0.18 * (brokerage + exchange + sebi);
  const stt = isSell ? 0.00025 * turnover : 0;
  const stamp = isSell ? 0 : 0.00003 * turnover;

  return brokerage + exchange + sebi + gst + stt + stamp;
}

function tradeBreakdown(t) {
  if (Number.isFinite(t.manualPnl)) {
    return {
      buyValue: (+t.buyQty || 0) * (+t.buyPrice || 0),
      sellValue: (+t.sellQty || 0) * (+t.sellPrice || 0),
      gross: null,
      fees: null,
      net: t.manualPnl,
      statement: true
    };
  }

  const bq = +t.buyQty || 0;
  const bp = +t.buyPrice || 0;
  const sq = +t.sellQty || 0;
  const sp = +t.sellPrice || 0;

  const buyValue = bq * bp;
  const sellValue = sq * sp;
  const buyFee = charges(t.type, bq, bp, false);
  const sellFee = charges(t.type, sq, sp, true);
  const isClosed = sq > 0 && sp > 0;
  const gross = isClosed ? sq * (sp - bp) : 0;

  // For Open Holdings (not yet sold), show buy fees in table but keep Net P&L as 0 until closed
  return {
    buyValue,
    sellValue,
    gross,
    fees: isClosed ? buyFee + sellFee : buyFee,
    net: isClosed ? gross - buyFee - sellFee : 0,
    statement: false
  };
}

function pnl(t) {
// ... existing code ...
function render() {
  // Always sort trades chronologically by date before rendering
  const sortedTrades = [...trades].sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const total = sortedTrades.reduce((a, t) => a + pnl(t), 0);

  const realized = sortedTrades
    .filter(t => +t.sellQty > 0 && +t.sellPrice > 0)
    .reduce((a, t) => a + pnl(t), 0);

  $('totalPnl').textContent = money(total);
  $('totalPnl').className = total >= 0 ? 'positive' : 'negative';

  $('realizedPnl').textContent = money(realized);
  $('realizedPnl').className = realized >= 0 ? 'positive' : 'negative';

  $('closedCount').textContent = sortedTrades.filter(
    t => +t.sellQty > 0 && +t.sellPrice > 0
  ).length;

  $('openCount').textContent = sortedTrades.filter(
    t => +t.buyQty > 0 && (+t.sellQty === 0 || +t.sellPrice === 0)
  ).length;

  $('tradeRows').innerHTML = sortedTrades.map(t => {
// ... existing code ...

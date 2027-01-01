import { firebaseConfig } from './firebase-config.js';
import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-app.js';
import {
  getFirestore,
  doc,
  onSnapshot,
  setDoc,
  enableIndexedDbPersistence
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js';

const $ = id => document.getElementById(id);
const KEY = 'icici-trading-tracker-v1';

const seed = [
  {date:'11-May-2026',type:'Intraday',stock:'ICINIF',buyQty:1,buyPrice:269.46,sellQty:1,sellPrice:269.4,notes:'Closed (P&L Statement)',manualPnl:-0.26},
  {date:'28-Oct-2026',type:'Intraday',stock:'PUNBAN (PNB)',buyQty:42,buyPrice:121,sellQty:42,sellPrice:120.95,notes:'Closed (P&L Statement)',manualPnl:-6.04},
  {date:'29-Oct-2026',type:'Intraday',stock:'JIOPLA',buyQty:5,buyPrice:1468.3,sellQty:5,sellPrice:1384,notes:'Closed (P&L Statement)',manualPnl:-426.92},
  {date:'25-Sep / 12-Oct',type:'Delivery',stock:'PUNBAN (PNB)',buyQty:1,buyPrice:116.47,sellQty:1,sellPrice:115.4,notes:'Closed (P&L Statement)',manualPnl:-1.86},
  {date:'23-Nov / 01-Dec',type:'Delivery',stock:'PUNBAN (PNB)',buyQty:34,buyPrice:150.65,sellQty:34,sellPrice:152,notes:'Closed (+₹9.30 Profit)',manualPnl:9.30},
  {date:'Oct–Dec DP Fee',type:'Delivery',stock:'DP Charges (Delivery Sells)',buyQty:0,buyPrice:0,sellQty:0,sellPrice:0,notes:'Bank Debits (~2-3 Delivery Sells)',manualPnl:-54},
  {date:'02-Dec-2026',type:'Intraday',stock:'PUNBAN (PNB)',buyQty:150,buyPrice:149,sellQty:150,sellPrice:148.86,notes:'Closed (02-Dec Contract Note)'},
  {date:'02-Dec-2026',type:'Delivery',stock:'CENTRALBK',buyQty:21,buyPrice:33.55,sellQty:0,sellPrice:0,notes:'OPEN HOLDING (21 Shares)'}
];

function normalizeTrades(list) {
  const used = new Set();

  return list.map((t, i) => {
    const stock = String(t.stock || 'trade').replace(/[^a-z0-9]/gi, '');
    const base = t.id != null && String(t.id).trim()
      ? String(t.id)
      : `legacy-${i}-${stock}`;

    let id = base;
    let suffix = 1;

    while (used.has(id)) {
      id = `${base}-${suffix++}`;
    }

    used.add(id);
    return { ...t, id };
  });
}

function load() {
  try {
    const value = JSON.parse(localStorage.getItem(KEY));
    if (Array.isArray(value)) return normalizeTrades(value);
  } catch (e) {
    console.error('Local data loading error:', e);
  }

  return normalizeTrades(seed);
}

let trades = load();
let db = null;
let auth = null;
let docRef = null;
let stopSync = null;
let saveTimer = null;
let editingId = null;
let activeFilter = 'all';
let searchQuery = '';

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
  return tradeBreakdown(t).net;
}

function money(n) {
  return '₹' + Number(n || 0).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
}

function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  }[c]));
}

function render() {
  // Always sort trades chronologically by date before rendering
  const sortedTrades = [...trades].sort((a, b) => (a.date || '').localeCompare(b.date || ''));

  const filteredTrades = sortedTrades.filter(t => {
    const matchSearch = !searchQuery || (t.stock || '').toLowerCase().includes(searchQuery);
    const isOpen = +t.buyQty > 0 && (+t.sellQty === 0 || +t.sellPrice === 0);
    const matchFilter = activeFilter === 'all'
      || (activeFilter === 'open' ? isOpen : t.type === activeFilter);
    return matchSearch && matchFilter;
  });

  const total = sortedTrades.reduce((a, t) => a + pnl(t), 0);

  const realized = sortedTrades
    .filter(t => +t.sellQty > 0 && +t.sellPrice > 0)
    .reduce((a, t) => a + pnl(t), 0);

  // Calculate Today's Net P&L based on local YYYY-MM-DD date
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const todayTrades = sortedTrades.filter(t => t.date === todayStr);
  const todayTotal = todayTrades.reduce((a, t) => a + pnl(t), 0);

  $('totalPnl').textContent = money(total);
  $('totalPnl').className = total >= 0 ? 'positive' : 'negative';

  if ($('todayPnl')) {
    $('todayPnl').textContent = money(todayTotal);
    $('todayPnl').className = todayTotal >= 0 ? 'positive' : 'negative';
  }
  if ($('todayCount')) {
    $('todayCount').textContent = `${todayTrades.length} trade${todayTrades.length === 1 ? '' : 's'} today (${todayStr})`;
  }

  $('realizedPnl').textContent = money(realized);
  $('realizedPnl').className = realized >= 0 ? 'positive' : 'negative';

  $('closedCount').textContent = sortedTrades.filter(
    t => +t.sellQty > 0 && +t.sellPrice > 0
  ).length;

  $('openCount').textContent = sortedTrades.filter(
    t => +t.buyQty > 0 && (+t.sellQty === 0 || +t.sellPrice === 0)
  ).length;

  $('tradeRows').innerHTML = filteredTrades.map(t => {
    const d = tradeBreakdown(t);
    const v = d.net;

    return `
      <tr>
        <td>${esc(t.date)}</td>
        <td>${esc(t.type)}</td>
        <td><b>${esc(t.stock)}</b></td>
        <td>${t.buyQty}</td>
        <td>${money(t.buyPrice)}</td>
        <td>${t.sellQty}</td>
        <td>${money(t.sellPrice)}</td>
        <td>${money(d.buyValue)}</td>
        <td>${money(d.sellValue)}</td>
        <td class="${d.gross === null ? '' : d.gross >= 0 ? 'positive' : 'negative'}">
          ${d.gross === null ? 'Statement' : money(d.gross)}
        </td>
        <td>${d.fees === null ? 'Included' : money(d.fees)}</td>
        <td>${esc(t.notes || '')}</td>
        <td class="${v >= 0 ? 'positive' : 'negative'}">${money(v)}</td>
        <td class="row-actions">
          <button type="button" class="edit-btn" data-edit="${esc(t.id)}">Edit</button>
          <button type="button" class="delete-btn" data-delete="${esc(t.id)}">Delete</button>
        </td>
      </tr>
    `;
  }).join('');

  renderScenarios();
}

function renderScenarios() {
  const loss = Math.abs(Math.min(
    0,
    trades.reduce((a, t) => a + pnl(t), 0)
  ));

  const scenarios = [
    ['CENTRALBK · Current 21 shares', 21, 33.55, 0],
    ['CENTRALBK · 130 shares', 130, 33.54, 0],
    ['CENTRALBK · 130 shares + ₹500 profit', 130, 33.54, 500]
  ];

  $('scenarioList').innerHTML = scenarios.map(([name, q, p, profit]) =>
    `<div class="scenario">
      <span>${name}<br><small class="muted">Qty ${q} · Buy ${money(p)}</small></span>
      <b>${money(targetPrice('Delivery', q, p, loss, profit))}</b>
    </div>`
  ).join('');
}

function targetPrice(type, q, buy, loss, profit) {
  if (!q || !buy) return 0;

  let lo = buy;
  let hi = buy * 10;

  for (let i = 0; i < 100; i++) {
    const mid = (lo + hi) / 2;
    const net = q * (mid - buy)
      - charges(type, q, buy, false)
      - charges(type, q, mid, true);

    if (net >= loss + profit) hi = mid;
    else lo = mid;
  }

  return Math.ceil(hi * 100) / 100;
}

function syncStatus(msg, cls = '') {
  const el = $('syncState');
  el.textContent = '● ' + msg;
  el.className = 'sync ' + cls;
}

function queueSync() {
  if (!db || !docRef) return;

  clearTimeout(saveTimer);

  saveTimer = setTimeout(async () => {
    try {
      await setDoc(docRef, {
        trades,
        updatedAt: Date.now()
      });

      syncStatus('Synced', 'live');
    } catch (e) {
      syncStatus('Backup pending · reconnect internet', 'error');
      console.error(e);
    }
  }, 450);
}

async function initSync() {
  if (!firebaseConfig) {
    syncStatus('Local mode');
    return;
  }

  try {
    const app = initializeApp(firebaseConfig);
    db = getFirestore(app);

    try {
      await enableIndexedDbPersistence(db);
      syncStatus('Offline storage ready', 'live');
    } catch (e) {
      if (
        e.code === 'failed-precondition' ||
        e.code === 'unimplemented'
      ) {
        console.warn('Persistent cache unavailable:', e.code);
      } else {
        console.warn(e);
      }
    }

    auth = getAuth(app);
    $('cloudLogin').classList.remove('hidden');

    onAuthStateChanged(auth, user => {
      if (!user) {
        docRef = null;
        $('cloudLogin').classList.remove('hidden');
        if ($('logoutBtn')) $('logoutBtn').classList.add('hidden');
        syncStatus(
          navigator.onLine ? 'Sign in to back up' : 'Offline · sign in required'
        );
        return;
      }

      // Sign in hone ke baad login box chhupa dein aur Logout button dikhayein
      $('cloudLogin').classList.add('hidden');
      if ($('logoutBtn')) $('logoutBtn').classList.remove('hidden');

      if (stopSync) stopSync();

      docRef = doc(db, 'privateTrackers', user.uid);

      stopSync = onSnapshot(docRef, snap => {
        if (snap.exists() && Array.isArray(snap.data().trades)) {
          const cloudTrades = snap.data().trades;
          const normalized = normalizeTrades(cloudTrades);
          const idsChanged = cloudTrades.some(
            (t, i) => t.id !== normalized[i].id
          );

          trades = normalized;
          saveLocal();
          render();

          if (idsChanged) queueSync();
        } else {
          queueSync();
        }

        syncStatus(
          navigator.onLine
            ? 'Backed up · offline ready'
            : 'Offline · changes will upload later',
          'live'
        );
      }, e => {
        syncStatus('Backup pending · reconnect internet', 'error');
        console.error(e);
      });
    });

    $('cloudSignIn').onclick = async () => {
      try {
        await signInWithEmailAndPassword(
          auth,
          $('cloudEmail').value.trim(),
          $('cloudPassword').value
        );
        $('cloudMessage').textContent = 'Signed in.';
      } catch (e) {
        $('cloudMessage').textContent = e.message;
      }
    };

    $('cloudCreate').onclick = async () => {
      try {
        await createUserWithEmailAndPassword(
          auth,
          $('cloudEmail').value.trim(),
          $('cloudPassword').value
        );
        $('cloudMessage').textContent =
          'Account created. Use this same login on your other devices.';
      } catch (e) {
        $('cloudMessage').textContent = e.message;
      }
    };

    if ($('logoutBtn')) {
      $('logoutBtn').onclick = () => signOut(auth);
    }

  } catch (e) {
    syncStatus('Setup required', 'error');
    console.error(e);
  }
}

function showDialog() {
  editingId = null;

  $('dialogTitle').textContent = 'Add New Trade';
  $('fDate').value = new Date().toISOString().slice(0, 10);
  $('fType').value = 'Intraday';
  $('fStock').value = '';
  $('fBuyQty').value = '';
  $('fBuyPrice').value = '';
  $('fSellQty').value = '0';
  $('fSellPrice').value = '0';
  $('fNotes').value = '';

  $('tradeDialog').showModal();
}

function editTrade(id) {
  const t = trades.find(x => String(x.id) === String(id));

  if (!t) {
    alert('Trade record not found. Please refresh the app.');
    return;
  }

  editingId = t.id;

  $('dialogTitle').textContent = 'Edit Trade';
  $('fDate').value = /^\d{4}-\d{2}-\d{2}$/.test(t.date)
    ? t.date
    : new Date().toISOString().slice(0, 10);

  $('fType').value = t.type || 'Intraday';
  $('fStock').value = t.stock || '';
  $('fBuyQty').value = t.buyQty ?? 0;
  $('fBuyPrice').value = t.buyPrice ?? 0;
  $('fSellQty').value = t.sellQty ?? 0;
  $('fSellPrice').value = t.sellPrice ?? 0;
  $('fNotes').value = t.notes || '';

  $('tradeDialog').showModal();
}

$('addTop').onclick = showDialog;
$('addTrade').onclick = showDialog;

// Search & Filter events
if ($('searchStock')) {
  $('searchStock').addEventListener('input', e => {
    searchQuery = e.target.value.trim().toLowerCase();
    render();
  });
}

document.querySelectorAll('.pill').forEach(btn => {
  btn.onclick = () => {
    document.querySelectorAll('.pill').forEach(p => p.classList.toggle('active', p === btn));
    activeFilter = btn.dataset.filter;
    render();
  };
});

$('tradeRows').addEventListener('click', e => {
  const edit = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-delete]');

  if (edit) {
    editTrade(edit.dataset.edit);
    return;
  }

  if (del) {
    const id = del.dataset.delete;
    const t = trades.find(x => String(x.id) === String(id));

    if (!t) {
      alert('Trade record not found. Please refresh the app.');
      return;
    }

    if (confirm(
      `Delete ${t.stock || 'this trade'} from history? This will also update Overall Net P&L. This action cannot be undone unless you have a backup.`
    )) {
      trades = trades.filter(x => String(x.id) !== String(id));

      saveLocal();
      render();
      queueSync();
    }
  }
});

$('tradeForm').addEventListener('submit', e => {
  e.preventDefault();

  const t = {
    id: editingId || `trade-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    date: $('fDate').value,
    type: $('fType').value,
    stock: $('fStock').value.trim().toUpperCase(),
    buyQty: +$('fBuyQty').value,
    buyPrice: +$('fBuyPrice').value,
    sellQty: +$('fSellQty').value,
    sellPrice: +$('fSellPrice').value,
    notes: $('fNotes').value.trim()
  };

  if (editingId) {
    const i = trades.findIndex(x => String(x.id) === String(editingId));

    if (i >= 0) {
      const old = trades[i];
      const numbersChanged =
        old.type !== t.type ||
        +old.buyQty !== t.buyQty ||
        +old.buyPrice !== t.buyPrice ||
        +old.sellQty !== t.sellQty ||
        +old.sellPrice !== t.sellPrice;

      // Only clear manualPnl if trade type, quantity, or price was actually changed
      if (numbersChanged && Number.isFinite(old.manualPnl)) {
        delete old.manualPnl;
      }

      trades[i] = { ...old, ...t };
    }
  } else {
    trades.push(t);
  }

  saveLocal();
  render();
  queueSync();

  $('tradeDialog').close();
  editingId = null;
});

document.querySelectorAll('.tab').forEach(b => {
  b.onclick = () => {
    document.querySelectorAll('.tab').forEach(x =>
      x.classList.toggle('active', x === b)
    );

    $('tradesPanel').classList.toggle(
      'hidden',
      b.dataset.tab !== 'trades'
    );

    $('targetPanel').classList.toggle(
      'hidden',
      b.dataset.tab !== 'target'
    );
  };
});

$('calculateTarget').onclick = () => {
  const q = +$('targetQty').value;
  const b = +$('targetBuy').value;
  const loss = +$('targetLoss').value;
  const profit = +$('targetProfit').value;
  const type = $('targetType').value;

  const price = targetPrice(type, q, b, loss, profit);

  $('targetPrice').textContent = money(price);
  $('targetGain').textContent =
    `Required gain: ${((price - b) / b * 100).toFixed(2)}% · Includes estimated workbook-style charges`;
};

$('exportBtn').onclick = () => {
  download(
    'trading-tracker-backup.json',
    JSON.stringify({ trades, exportedAt: new Date().toISOString() }, null, 2),
    'application/json'
  );
};

$('csvBtn').onclick = () => {
  const rows = [
    ['Date', 'Type', 'Stock', 'Buy Qty', 'Buy Price', 'Sell Qty', 'Sell Price', 'Notes', 'Net P&L'],
    ...trades.map(t => [
      t.date, t.type, t.stock, t.buyQty, t.buyPrice,
      t.sellQty, t.sellPrice, t.notes, pnl(t).toFixed(2)
    ])
  ];

  download(
    'trading-tracker.csv',
    rows.map(r =>
      r.map(v => '"' + String(v ?? '').replaceAll('"', '""') + '"').join(',')
    ).join('\n'),
    'text/csv'
  );
};

function download(name, data, type) {
  const a = document.createElement('a');
  const u = URL.createObjectURL(new Blob([data], { type }));

  a.href = u;
  a.download = name;
  a.click();

  URL.revokeObjectURL(u);
}

$('importFile').onchange = async e => {
  const f = e.target.files[0];
  if (!f) return;

  try {
    const j = JSON.parse(await f.text());
    const arr = Array.isArray(j) ? j : j.trades;

    if (!Array.isArray(arr)) throw Error('Invalid backup');

    if (confirm('Replace current trade records with imported backup?')) {
      trades = normalizeTrades(arr);
      saveLocal();
      render();
      queueSync();
    }
  } catch (err) {
    alert('Could not import this backup file.');
  }

  e.target.value = '';
};

render();
initSync();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(console.error);
  });
}

window.addEventListener('online', () => {
  if (docRef) queueSync();
  syncStatus('Internet restored · backup syncing', 'live');
});

window.addEventListener('offline', () => {
  syncStatus('Offline · saved on this phone', 'live');
});

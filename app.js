```javascript
// ... existing code ...
  $('openCount').textContent = trades.filter(
    t => +t.buyQty > 0 && (+t.sellQty === 0 || +t.sellPrice === 0)
  ).length;

  // Sort trades chronologically (date-wise, oldest to newest)
  const sortedTrades = [...trades].sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    return da.localeCompare(db);
  });

  $('tradeRows').innerHTML = sortedTrades.map(t => {
    const d = tradeBreakdown(t);
    const v = d.net;
// ... existing code ...
```

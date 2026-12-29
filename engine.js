'use strict';
// A deterministic paper ledger, shared between the browser and the test runner.
// The caller owns clock / quote generation. The ledger never initiates I/O.
const WhiteChartsEngine = (() => {
  function createPaper(start = 100000) {
    if (!Number.isFinite(start) || start < 0) throw new RangeError('Invalid starting balance');
    const positions = new Map(),
      history = [],
      pending = new Map();
    let sequence = 0,
      pnl = 0;
    const cents = (n) => Math.round((n + Math.sign(n) * 1e-9) * 100) / 100;
    const fail = (error) => ({ ok: false, error });
    const fresh = (q) =>
      q && !q.stale && Number.isFinite(q.bid) && Number.isFinite(q.ask) && q.bid > 0 && q.ask >= q.bid;
    const canFill = (o, q) =>
      o.limit === null || (o.side === 'buy' ? q.ask <= o.limit : q.bid >= o.limit);

    function fill(o, quote) {
      const { id, symbol, qty, multiplier, side } = o;
      const price = side === 'buy' ? quote.ask : quote.bid;
      const delta = side === 'buy' ? qty : -qty;
      // Signed lots let a single fill reduce, close, or reverse an existing position.
      const old = positions.get(symbol);
      const held = old ? old.qty : 0;
      const next = held + delta;
      const before = cents(pnl);
      // On reversal the residual lots start at this execution price.
      let avg = price;
      if (held && Math.sign(held) === Math.sign(delta)) {
        avg = (old.avg * Math.abs(held) + price * qty) / Math.abs(next);
      } else if (held) {
        const closed = Math.min(Math.abs(held), qty);
        pnl += (price - old.avg) * Math.sign(held) * closed * multiplier;
        if (Math.sign(next) === Math.sign(held)) avg = old.avg;
      }
      if (next) positions.set(symbol, { symbol, qty: next, avg, multiplier });
      else positions.delete(symbol);
      pending.delete(id);
      const execution = { id, symbol, side, qty, price, realized: cents(cents(pnl) - before) };
      history.unshift(execution);
      return { ...execution };
    }

    function submit({ symbol, side, qty, limit = null, multiplier = 1 } = {}, quote) {
      if (typeof symbol !== 'string' || !symbol.trim()) return fail('Choose an instrument.');
      if (side !== 'buy' && side !== 'sell') return fail('Choose Buy or Sell.');
      if (!Number.isSafeInteger(qty) || qty < 1) return fail('Enter a positive whole quantity.');
      if (limit !== null && (!Number.isFinite(limit) || limit <= 0))
        return fail('Enter a valid limit price.');
      if (!Number.isSafeInteger(multiplier) || multiplier < 1) return fail('Invalid multiplier.');
      const existing =
        positions.get(symbol) || Array.from(pending.values()).find((o) => o.symbol === symbol);
      if (existing && existing.multiplier !== multiplier) return fail('Check the contract multiplier.');
      if (!fresh(quote)) return fail('Waiting for a fresh quote.');
      const order = { id: ++sequence, symbol, side, qty, limit, multiplier };
      if (canFill(order, quote)) return { ok: true, fill: fill(order, quote) };
      pending.set(order.id, order);
      return { ok: true, order: { ...order } };
    }

    function tick(symbol, quote) {
      const filled = [];
      if (fresh(quote)) {
        for (const order of pending.values()) {
          if (order.symbol === symbol && canFill(order, quote)) filled.push(fill(order, quote));
        }
      }
      return filled;
    }

    // A repeated close is a no-op. A successful close retires all resting orders on this contract.
    function flatten(symbol, quote) {
      const position = positions.get(symbol);
      if (!position) return fail('No open position.');
      const result = submit(
        {
          symbol,
          side: position.qty > 0 ? 'sell' : 'buy',
          qty: Math.abs(position.qty),
          multiplier: position.multiplier,
        },
        quote,
      );
      if (result.ok) {
        for (const order of pending.values()) if (order.symbol === symbol) pending.delete(order.id);
      }
      return result;
    }

    return {
      submit,
      tick,
      flatten,
      cancel(id) {
        return pending.delete(Number(id));
      },
      get positions() {
        return Array.from(positions.values(), (p) => ({ ...p }));
      },
      get fills() {
        return history.map((f) => ({ ...f }));
      },
      get orders() {
        return Array.from(pending.values(), (o) => ({ ...o }));
      },
      get balance() {
        return cents(start + cents(pnl));
      },
      get realized() {
        return cents(pnl);
      },
    };
  }

  return Object.freeze({ createPaper });
})();
if (typeof module !== 'undefined') module.exports = WhiteChartsEngine;

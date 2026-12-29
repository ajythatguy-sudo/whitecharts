'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createPaper } = require('./engine.js');

const contract = 'WX01 604 Call 7D';
const ask = { bid: 1.95, ask: 2 };
const ticket = { symbol: contract, side: 'buy', qty: 1, multiplier: 100 };
const sell = { ...ticket, side: 'sell' };

test('a long uses ask at entry and bid at exit, with a 100-unit multiplier', () => {
  const book = createPaper();
  assert.equal(book.submit(ticket, ask).fill.price, 2);
  assert.equal(book.flatten(contract, { bid: 2.15, ask: 2.25 }).fill.realized, 15);
  assert.equal(book.balance, 100015);
  assert.deepEqual(book.positions, []);
});

test('a short sells at bid and covers at ask', () => {
  const book = createPaper();
  book.submit({ ...sell, qty: 3 }, ask);
  assert.equal(book.flatten(contract, { bid: 1.8, ask: 1.9 }).fill.realized, 15);
  assert.equal(book.balance, 100015);
});

test('weighted average survives a partial close and realized profit accumulates', () => {
  const book = createPaper();
  book.submit({ ...ticket, qty: 2 }, ask);
  book.submit(ticket, { bid: 2.2, ask: 2.3 });
  assert.equal(book.positions[0].avg, 2.1);
  book.submit(sell, { bid: 2.4, ask: 2.5 });
  assert.equal(book.realized, 30);
  assert.equal(book.positions[0].qty, 2);
  assert.equal(book.positions[0].avg, 2.1);
  book.flatten(contract, { bid: 1.99, ask: 2.03 });
  assert.equal(book.realized, 8);
});

test('selling through zero realizes only closed lots and rebases the residual short', () => {
  const book = createPaper();
  book.submit(ticket, ask);
  book.submit({ ...sell, qty: 3 }, { bid: 1.7, ask: 1.8 });
  assert.equal(book.realized, -30);
  assert.equal(book.positions[0].qty, -2);
  assert.equal(book.positions[0].avg, 1.7);
});

test('a repeated close cannot open a new position', () => {
  const book = createPaper();
  book.submit(ticket, ask);
  assert.equal(book.flatten(contract, ask).ok, true);
  assert.equal(book.flatten(contract, ask).ok, false);
  assert.deepEqual(book.positions, []);
  assert.equal(book.fills.length, 2);
});

test('a resting limit waits for its own contract and fills once with price improvement', () => {
  const book = createPaper();
  book.submit({ ...ticket, limit: 1.9 }, ask);
  const market = { bid: 1.7, ask: 1.8 };
  assert.equal(book.tick('WX01 604 Put 7D', market).length, 0);
  assert.equal(book.tick(contract, ask).length, 0);
  assert.equal(book.tick(contract, market)[0].price, 1.8);
  assert.deepEqual(book.tick(contract, market), []);
  assert.equal(book.orders.length, 0);
  assert.equal(book.positions[0].qty, 1);
});

test('a sell limit takes the bid, never the ask', () => {
  const book = createPaper();
  book.submit({ ...sell, limit: 2 }, ask);
  assert.equal(book.fills.length, 0);
  assert.equal(book.tick(contract, { bid: 2, ask: 2.1 })[0].price, 2);
});

test('a canceled order stays retired when a matching tick arrives', () => {
  const book = createPaper();
  const { order } = book.submit({ ...ticket, limit: 1.9 }, ask);
  assert.equal(book.cancel(order.id), true);
  assert.equal(book.cancel(order.id), false);
  assert.deepEqual(book.tick(contract, { bid: 1.7, ask: 1.8 }), []);
});

test('stale, crossed and missing quotes cannot create, close or fill orders', () => {
  const book = createPaper();
  book.submit(ticket, ask);
  book.submit({ ...ticket, limit: 1.9 }, ask);
  for (const quote of [
    null,
    {},
    { bid: 1, ask: 1.1, stale: true },
    { bid: 1.2, ask: 1.1 },
    { bid: 0, ask: 1 },
    { bid: 1, ask: Infinity },
  ]) {
    assert.equal(book.submit(ticket, quote).ok, false);
    assert.equal(book.flatten(contract, quote).ok, false);
    assert.deepEqual(book.tick(contract, quote), []);
  }
  assert.equal(book.positions[0].qty, 1);
  assert.equal(book.orders.length, 1);
});

test('flatten retires only this contract’s orders', () => {
  const book = createPaper();
  book.submit(ticket, ask);
  const other = 'WX01 604 Put 7D';
  book.submit({ ...sell, limit: 2.1 }, ask);
  book.submit({ ...sell, limit: 2.1, symbol: other }, ask);
  book.flatten(contract, ask);
  assert.equal(book.orders.length, 1);
  assert.equal(book.orders[0].symbol, other);
  assert.deepEqual(book.tick(contract, { bid: 2.3, ask: 2.4 }), []);
});

test('invalid quantities, limits and inconsistent multipliers leave state untouched', () => {
  const book = createPaper();
  book.submit(ticket, ask);
  for (const invalid of [
    { qty: 0 },
    { qty: 0.5 },
    { multiplier: 1 },
    { limit: -1 },
    { limit: NaN },
    { side: 'hold' },
    { symbol: ' ' },
  ])
    assert.equal(book.submit({ ...ticket, ...invalid }, ask).ok, false);
  assert.equal(book.fills.length, 1);
  assert.equal(book.orders.length, 0);
});

test('published snapshots cannot mutate live orders, fills or positions', () => {
  const book = createPaper();
  book.submit(ticket, ask);
  const { order } = book.submit({ ...ticket, limit: 1.5 }, ask);
  order.limit = 9;
  book.orders[0].limit = 9;
  book.positions[0].qty = -1;
  book.fills[0].price = 2.4;
  assert.equal(book.positions[0].qty, 1);
  assert.equal(book.fills[0].price, 2);
  assert.deepEqual(book.tick(contract, ask), []);
});

test('runtime assets contain no remote imports, network clients, or persistent storage', () => {
  for (const file of ['index.html', 'styles.css', 'engine.js', 'terminal.js']) {
    const text = readFileSync(join(__dirname, file), 'utf8');
    assert.doesNotMatch(
      text,
      /https?:|@import|\b(?:fetch|WebSocket|XMLHttpRequest|EventSource|sendBeacon|localStorage|sessionStorage|indexedDB|cookie)\b/i,
    );
    if (file === 'index.html') assert.match(text, /connect-src 'none'/);
  }
});

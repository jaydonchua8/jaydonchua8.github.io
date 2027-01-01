import test from 'node:test';
import assert from 'node:assert/strict';
import { Lowest, Market, STOCKS, clock, group, random, type StockId } from '../src/market.ts';
import { Desk, POWER } from '../src/desk.ts';
import { replay, walk, type Plan, type Side } from '../src/engine.ts';

test('the same seed gives the same market', () => {
  const a = new Market(STOCKS.small, 3, 1), b = new Market(STOCKS.small, 3, 1), c = new Market(STOCKS.small, 4, 1);
  for (let i = 0; i < 500; i++) { a.step(); b.step(); c.step(); }
  assert.deepEqual(a.bars, b.bars);
  assert.deepEqual(a.book, b.book);
  assert.notDeepEqual(a.bars, c.bars);
});

test('quotes never cross and bars hold together', () => {
  for (const id of Object.keys(STOCKS) as StockId[]) {
    const m = new Market(STOCKS[id], 9, 2);
    assert.equal(m.bars.length, 780);
    for (let i = 0; i < 3000; i++) {
      m.step();
      assert.ok(m.bid < m.ask);
      const { bids, asks } = m.book;
      assert.ok(bids[0].price === m.bid && asks[0].price === m.ask && bids[0].size > 0 && asks[0].size > 0);
    }
    for (const b of m.bars) assert.ok(b.low <= Math.min(b.open, b.close) && b.high >= Math.max(b.open, b.close));
    const five = group(m.bars, 5);
    assert.equal(five.length, Math.ceil(m.bars.length / 5));
    assert.equal(five.reduce((s, b) => s + b.volume, 0), m.bars.reduce((s, b) => s + b.volume, 0));
  }
});

test('Lowest agrees with looking back through the whole window', () => {
  const r = random(21), seen: number[] = [], low = new Lowest(50);
  for (let i = 0; i < 5000; i++) {
    const v = Math.round(r.normal() * 20), window = seen.slice(-50);
    assert.equal(low.beats(v), window.length ? Math.max(0, Math.min(...window) - v) : 0);
    seen.push(v);
  }
});

test('the replay matches what stops really get', () => {
  // Keep a stop somewhere under the price, and when it goes off compare the fill with what the replay said beforehand.
  for (const [id, qty] of [['mid', 1500], ['small', 1500]] as const) {
    const m = new Market(STOCKS[id], 31, 1), r = random(32);
    let real = 0, said = 0, hits = 0, stop = 0, guess = 0;
    const place = () => {
      stop = m.bid - Math.round(STOCKS[id].move * (10 + 30 * r.next()));
      guess = stop - replay(stop, 1, m.movesAgainst(1), qty).price;
    };
    place();
    for (let i = 0; i < 600_000; i++) {
      m.step();
      if (m.bid > stop) { if (m.bid - stop > STOCKS[id].move * 60) place(); continue; }
      const got = walk(m.book.bids, qty);
      real += stop - (got.value + got.left * got.last) / qty; said += guess; hits++;
      place();
    }
    assert.ok(hits > 300, `${hits} hits`);
    assert.ok(Math.abs(real - said) / real < 0.1, `${id}: really ${(real / hits).toFixed(2)} cents past the stop, the replay said ${(said / hits).toFixed(2)}`);
  }
});

test('nothing trades during a halt', () => {
  const m = new Market(STOCKS.mid, 2, 1), before = m.book;
  m.halted = true;
  for (let i = 0; i < 100; i++) m.step();
  assert.deepEqual(m.book, before);
});

test('the clock runs from 9:30 to 4:00', () => {
  assert.equal(clock(0), '9:30');
  assert.equal(clock(210), '1:00');
  assert.equal(clock(389), '3:59');
  assert.equal(clock(390), '9:30');
  assert.equal(clock(72, 7), '10:42:07');
});

const planFor = (m: Market, side: Side, away: number): Plan => {
  const from = side === 1 ? m.ask : m.bid;
  return { side, stop: from - side * away, target: from + side * 2 * away, risk: 50_000 };
};

test('every trade ends flat, at the stop or the target, and the money adds up', () => {
  let stops = 0, targets = 0;
  for (let seed = 1; seed <= 80; seed++) {
    const m = new Market(STOCKS.small, seed), side: Side = seed % 2 ? 1 : -1;
    const desk = new Desk(m, planFor(m, side, 14));
    assert.ok(desk.send());
    const paid = desk.held.value, qty = desk.held.qty;
    assert.ok(qty > 0 && paid < POWER);
    for (let i = 0; i < 60_000 && !desk.ended.length; i++) desk.step();
    const end = desk.ended[0];
    assert.ok(end, 'the trade should end');
    assert.deepEqual(desk.held, { qty: 0, value: 0 });
    if (end.why === 'target') { targets++; assert.equal(end.made, side * (qty * desk.plan.target - paid)); }
    else { stops++; assert.ok(end.made < 0); }
    // Nothing else happens once you're out.
    for (let i = 0; i < 500; i++) desk.step();
    assert.equal(desk.ended.length, 1);
  }
  assert.ok(stops > 40 && targets > 8, `${stops} stops and ${targets} targets`);
});

test('a limit order waits for its price and fills there', () => {
  const m = new Market(STOCKS.mid, 5);
  const desk = new Desk(m, { ...planFor(m, 1, 40), limit: m.ask - 12 });
  const limit = desk.plan.limit!;
  assert.ok(desk.send());
  assert.ok(desk.waiting && !desk.held.qty);
  for (let i = 0; i < 20_000 && !desk.held.qty; i++) desk.step();
  assert.equal(desk.held.value / desk.held.qty, limit);
});

test('a blocked order says why and sends nothing', () => {
  const m = new Market(STOCKS.mid, 6), desk = new Desk(m, planFor(m, 1, 30));
  m.halted = true;
  assert.equal(desk.send(), false);
  assert.match(desk.notes[0].text, /^Not sent\. Trading is halted/);
  assert.equal(desk.held.qty, 0);
});

test('closing and cancelling leave nothing behind', () => {
  const m = new Market(STOCKS.mid, 8), desk = new Desk(m, planFor(m, -1, 60));
  desk.send(); desk.step(); desk.close();
  assert.equal(desk.held.qty, 0);
  assert.equal(desk.ended[0].why, 'you');
  desk.plan = { ...planFor(m, 1, 60), limit: m.ask - 30 };
  desk.send(); desk.close();
  assert.equal(desk.waiting, undefined);
});

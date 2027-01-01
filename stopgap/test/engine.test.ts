import test from 'node:test';
import assert from 'node:assert/strict';
import { entryLevels, fillTicket, lossAt, mostOut, replay, sizeForRisk, usualSize, walk, type Drop, type Level, type Plan, type Scene, type Side } from '../src/engine.ts';
import { random } from '../src/market.ts';

const rng = random(7);
const pick = (from: number, to: number) => from + Math.floor(rng.next() * (to - from + 1));
const ladder = (best: number, step: 1 | -1, n: number): Level[] =>
  Array.from({ length: n }, (_, i) => ({ price: best + step * i, size: rng.next() < 0.3 ? 0 : pick(1, 60) }));

test('walk takes the best prices first and never invents shares', () => {
  for (let k = 0; k < 2000; k++) {
    const levels = ladder(1000, 1, pick(0, 12)), qty = pick(0, 400);
    const each = levels.flatMap(l => Array(l.size).fill(l.price) as number[]);
    const got = walk(levels, qty), mine = each.slice(0, qty);
    assert.equal(got.qty, mine.length);
    assert.equal(got.left, qty - mine.length);
    assert.equal(got.value, mine.reduce((a, b) => a + b, 0));
    if (mine.length) assert.equal(got.last, mine.at(-1));
  }
});

const someDrops = (n: number, levels: number): Drop[] =>
  Array.from({ length: n }, () => ({ fresh: pick(1, 6), ladder: Array.from({ length: levels }, () => pick(0, 50)) }));

test('the size is the biggest one that stays inside the risk', () => {
  const seen = { risk: 0, orders: 0 };
  for (let k = 0; k < 1500; k++) {
    const side: Side = rng.next() < 0.5 ? 1 : -1, stop = 1000 - side * pick(3, 30);
    const entry = ladder(1000, side, pick(1, 12)), drops = someDrops(pick(1, 8), pick(1, 12));
    const heldQty = rng.next() < 0.4 ? pick(1, 40) : 0;
    const held = { qty: heldQty, value: heldQty * (1000 - side * pick(-10, 10)) };
    const risk = pick(50, 2500), got = sizeForRisk(side, entry, stop, drops, risk, held);

    // Try every size one share at a time.
    const most = Math.min(entry.reduce((s, l) => s + l.size, 0), mostOut(drops) - heldQty);
    let best = 0;
    for (let q = 1; q <= most; q++) if (lossAt(side, entry, stop, drops, q, held).loss <= risk) best = q;
    if (lossAt(side, entry, stop, drops, 0, held).loss > risk) best = 0;
    assert.equal(got.qty, best, JSON.stringify({ side, stop, risk, held, got, best }));
    seen[got.limit]++;
  }
  assert.ok(seen.risk > 300 && seen.orders > 300, JSON.stringify(seen));
});

test('a bigger size never loses less', () => {
  for (let k = 0; k < 300; k++) {
    const entry = ladder(1000, 1, 12), drops = someDrops(5, 12);
    let before = 0;
    for (let q = 1; q < 200; q++) {
      const { loss } = lossAt(1, entry, 980, drops, q);
      assert.ok(loss >= before - 1e-6);
      before = loss;
    }
  }
});

test('with endless orders and one-cent moves it matches the usual formula', () => {
  for (let k = 0; k < 500; k++) {
    const away = pick(1, 80), risk = pick(100, 100000);
    const got = sizeForRisk(1, [{ price: 2000, size: Infinity }], 2000 - away, [{ fresh: 1, ladder: [1e9] }], risk);
    assert.equal(got.qty, usualSize(risk, 2000, 2000 - away));
  }
});

test('replaying drops gives the average of every stop they could have hit', () => {
  for (let k = 0; k < 300; k++) {
    const drops = someDrops(pick(1, 6), 15), qty = pick(1, 120);
    // Put a stop at each price each drop went through, and sell into what was left.
    let paid = 0, hits = 0;
    for (const { fresh, ladder: sizes } of drops) for (let past = 0; past < fresh; past++) {
      const levels = Array.from(sizes, (size, i) => ({ price: 1000 - past - i, size }));
      const got = walk(levels, qty);
      paid += (got.value + got.left * (1000 - past - 15)) / qty; hits++;
    }
    assert.ok(Math.abs(replay(1000, 1, drops, qty).price - paid / hits) < 1e-6);
  }
});

test('a limit away from the market fills at its price, and one through it takes what is there', () => {
  const book = { bids: ladder(999, -1, 5), asks: [{ price: 1001, size: 30 }, { price: 1002, size: 30 }, { price: 1004, size: 30 }] };
  assert.deepEqual(entryLevels(1, book, 990), [{ price: 990, size: Infinity }]);
  assert.equal(walk(entryLevels(1, book, 1002), 100).value, 30 * 1001 + 30 * 1002 + 40 * 1002);
});

// The ticket

const book = {
  bids: Array.from({ length: 40 }, (_, i) => ({ price: 1998 - i, size: 100 })),
  asks: Array.from({ length: 40 }, (_, i) => ({ price: 2001 + i, size: 100 })),
};
const scene: Scene = { book, drops: [{ fresh: 3, ladder: Array(40).fill(100) }], held: { qty: 0, value: 0 }, power: 15_000_000, halted: false };
const plan: Plan = { side: 1, stop: 1970, target: 2080, risk: 50_000 };
const ids = (p: Partial<Plan>, s: Partial<Scene> = {}) => fillTicket({ ...plan, ...p }, { ...scene, ...s }).problems.map(x => x.id);

test('a good plan has no problems and risks what you said', () => {
  const t = fillTicket(plan, scene);
  assert.deepEqual(t.problems, []);
  assert.ok(t.loss <= 50_000 && t.loss > 49_900);
  assert.ok(t.usual.loss > 50_000);
  assert.ok(t.qty < t.usual.qty);
});

test('a plan that cannot work is blocked, and the fix works', () => {
  const cases: [Partial<Plan>, string][] = [
    [{ stop: 2010 }, 'stop-side'], [{ target: 1990 }, 'target-side'], [{ stop: 2000 }, 'stop-spread'],
    [{ side: -1 }, 'stop-side'], [{ side: -1, stop: 2030 }, 'target-side'], [{ side: -1, stop: 1999, target: 1900 }, 'stop-spread'],
  ];
  for (const [change, id] of cases) {
    const bad = { ...plan, ...change }, first = fillTicket(bad, scene).problems.find(p => p.id === id);
    assert.ok(first?.blocks && first.fix, `${id} should block and offer a fix`);
    const after = fillTicket({ ...bad, ...first.fix.plan }, scene);
    assert.ok(!after.problems.some(p => p.id === id), `${id} is still there after its fix`);
  }
});

test('halts, small risks, buying power and thin orders each get their own message', () => {
  assert.deepEqual(ids({}, { halted: true }), ['halted']);
  assert.deepEqual(ids({ risk: 10 }), ['too-small']);
  assert.deepEqual(ids({}, { power: 1_000_000 }), ['money']);
  assert.deepEqual(ids({ risk: 9_000_000, target: 2900 }), ['orders']);
  assert.deepEqual(ids({ target: 2004 }), ['poor']);
});

test('shares you hold count toward the risk', () => {
  const held = { qty: 800, value: 800 * 2003 };
  const t = fillTicket(plan, { ...scene, held });
  assert.ok(t.qty > 0 && t.qty < 800);
  assert.ok(t.loss <= 50_000);
  // Moving the stop up makes room for more shares.
  assert.ok(fillTicket({ ...plan, stop: 1985 }, { ...scene, held }).qty > t.qty);
  // Holding too much already blocks the order.
  assert.deepEqual(fillTicket(plan, { ...scene, held: { qty: 3000, value: 3000 * 2003 } }).problems.map(x => x.id), ['held']);
});

test('buying and shorting are mirror images', () => {
  const flip = (levels: Level[]) => levels.map(l => ({ price: 4000 - l.price, size: l.size }));
  const a = fillTicket(plan, scene);
  const b = fillTicket({ side: -1, stop: 2030, target: 1920, risk: 50_000 }, { ...scene, book: { bids: flip(book.asks), asks: flip(book.bids) } });
  assert.equal(a.qty, b.qty);
  assert.ok(Math.abs(a.loss - b.loss) < 1e-6 && Math.abs(a.gain - b.gain) < 1e-6);
});

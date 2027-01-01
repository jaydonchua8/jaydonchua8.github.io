// The math behind the ticket. No page code in here, so the tests and the study
// can use it too. Prices are in cents, sizes are in shares, money is in cents.

/** 1 means you buy first, -1 means you sell short first. */
export type Side = 1 | -1;

export interface Level { price: number; size: number }

/** Resting orders, best price first. */
export interface Book { bids: Level[]; asks: Level[] }

export interface Fill {
  /** Shares filled. */
  qty: number;
  /** Price times shares, added up. */
  value: number;
  /** Price of the last share. */
  last: number;
  /** Shares nobody was there to take. */
  left: number;
}

/** Fill `qty` shares from `levels`, best price first. */
export function walk(levels: Level[], qty: number): Fill {
  let left = qty, value = 0, last = levels.length ? levels[0].price : 0;
  for (const level of levels) {
    if (left <= 0) break;
    if (level.size <= 0) continue;
    const take = Math.min(left, level.size);
    value += take * level.price;
    last = level.price;
    left -= take;
  }
  return { qty: qty - left, value, last, left };
}

/**
 * One time the price fell to a new low: how many prices it went through that it
 * hadn't touched lately, and the shares left 0, 1, 2... cents below it right after.
 */
export interface Drop { fresh: number; ladder: ArrayLike<number> }

/**
 * Pretend the stop went off during each of the recent new lows, and see what
 * price `qty` shares would have got.
 *
 * A stop sits under where the price has been, so only a new low can hit it.
 * A drop through m new prices could have hit a stop at any of them, so it
 * counts m times, and lands (m - 1) / 2 past the stop on average.
 */
export function replay(stop: number, side: Side, drops: Drop[], qty: number) {
  let total = 0, weight = 0;
  const each: number[] = [];
  for (const { fresh, ladder } of drops) {
    let left = qty, down = 0;
    for (let i = 0; i < ladder.length && left > 0; i++) {
      const take = Math.min(left, ladder[i]);
      down += take * i; left -= take;
    }
    down += left * ladder.length; // nobody was there, so call it the worst price we know
    const past = (fresh - 1) / 2 + (qty ? down / qty : 0);
    each.push(stop - side * past);
    total += fresh * past; weight += fresh;
  }
  return { price: stop - side * (weight ? total / weight : 0), each };
}

/** Shares that could have got out in 9 out of 10 of those drops. */
export function mostOut(drops: Drop[]): number {
  if (!drops.length) return 0;
  const sums = drops.map(d => Array.from(d.ladder).reduce((a, b) => a + b, 0)).sort((a, b) => a - b);
  return sums[Math.floor(sums.length / 10)];
}

/** The prices an entry order would fill at. Without a limit it takes what's there now. */
export function entryLevels(side: Side, book: Book, limit?: number): Level[] {
  const there = side === 1 ? book.asks : book.bids;
  if (limit === undefined) return there;
  const now = there.filter(l => l.size > 0 && side * (limit - l.price) >= 0);
  return [...now, { price: limit, size: Infinity }];
}

/** Shares you already hold, and what you paid (or got) for them in total. */
export interface Held { qty: number; value: number }
export const NOTHING: Held = { qty: 0, value: 0 };

/** What you lose if `qty` more shares, and everything you hold, go out at the stop. */
export function lossAt(side: Side, entry: Level[], stop: number, drops: Drop[], qty: number, held: Held = NOTHING) {
  const into = walk(entry, qty), all = held.qty + into.qty;
  const out = replay(stop, side, drops, all);
  return { loss: side * (held.value + into.value - all * out.price), into, out };
}

export interface Sized {
  qty: number;
  /** What kept the size from being any bigger. */
  limit: 'risk' | 'orders';
}

/**
 * The most shares you can take so that the loss at the stop, fills included,
 * stays within `risk`. Every extra share gets a worse price on the way in and
 * on the way out, so the loss only grows, and halving the range finds the size.
 */
export function sizeForRisk(side: Side, entry: Level[], stop: number, drops: Drop[], risk: number, held: Held = NOTHING): Sized {
  const there = entry.reduce((sum, l) => sum + l.size, 0);
  const most = Math.max(0, Math.min(there, mostOut(drops) - held.qty));
  const fits = (qty: number) => lossAt(side, entry, stop, drops, qty, held).loss <= risk;
  if (!fits(0)) return { qty: 0, limit: 'risk' };
  let low = 0, high = most;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) low = mid; else high = mid - 1;
  }
  return { qty: low, limit: low < most ? 'risk' : 'orders' };
}

/** The size most people use: the risk divided by the distance to the stop. */
export function usualSize(risk: number, entry: number, stop: number): number {
  const away = Math.abs(entry - stop);
  return away ? Math.floor(risk / away) : 0;
}

// Checks before an order goes out

export interface Plan {
  side: Side;
  /** The price to get in at, or undefined to get in now. */
  limit?: number;
  stop: number;
  target: number;
  /** The most you're willing to lose, in cents. */
  risk: number;
}

export interface Problem {
  id: string;
  /** True when the order can't go out. */
  blocks: boolean;
  text: string;
  /** A change that solves it, with the words for its button. */
  fix?: { label: string; plan: Partial<Plan> };
}

export interface Scene {
  book: Book;
  /** The last few hundred new lows, or new highs if you're short. */
  drops: Drop[];
  held: Held;
  /** Money you can use, in cents. */
  power: number;
  halted: boolean;
}

export const price = (cents: number) => '$' + (cents / 100).toFixed(2);
export const money = (cents: number) => {
  const d = Math.round(cents / 100);
  return (d < 0 ? '-$' : '$') + Math.abs(d).toLocaleString('en-US');
};
export const count = (n: number) => Math.round(n).toLocaleString('en-US');

export interface Ticket {
  qty: number;
  /** The quote you see before filling: best ask when buying, best bid when selling. */
  quote: number;
  /** Average price on the way in. */
  avgIn: number;
  /** Average price on the way out if the stop goes off. */
  avgOut: number;
  /** What you'd lose at the stop, fills included. */
  loss: number;
  /** What you'd make at the target. */
  gain: number;
  /** Where you'd have got out in each of the recent drops. */
  outs: number[];
  /** The usual size, and what it would really lose. */
  usual: { qty: number; loss: number };
  problems: Problem[];
  limit: Sized['limit'] | 'money';
}

/** Everything the ticket shows, worked out from the plan and the market. */
export function fillTicket(plan: Plan, scene: Scene): Ticket {
  const { side, stop, target, risk } = plan;
  const { book, held, drops } = scene;
  const entry = entryLevels(side, book, plan.limit);
  const quote = side === 1 ? book.asks[0].price : book.bids[0].price;
  const from = plan.limit !== undefined && side * (plan.limit - quote) < 0 ? plan.limit : quote;
  const wrong = side * (from - stop) <= 0;

  const sized: Sized = wrong ? { qty: 0, limit: 'risk' } : sizeForRisk(side, entry, stop, drops, risk, held);
  const mostMoney = Math.floor((scene.power - held.value) / (from * 1.005));
  const qty = Math.max(0, Math.min(sized.qty, mostMoney));
  const { loss, into, out } = lossAt(side, entry, stop, drops, qty, held);
  const usual = wrong ? 0 : usualSize(risk, from, stop);

  const ticket: Ticket = {
    qty, quote, loss,
    avgIn: qty ? into.value / into.qty : from,
    avgOut: out.price, outs: out.each,
    gain: side * ((held.qty + qty) * target - held.value - into.value),
    usual: { qty: usual, loss: usual ? lossAt(side, entry, stop, drops, usual).loss : 0 },
    limit: qty < sized.qty ? 'money' : sized.limit,
    problems: [],
  };
  ticket.problems = check(plan, scene, ticket, from);
  return ticket;
}

function check(plan: Plan, scene: Scene, t: Ticket, from: number): Problem[] {
  const { side, stop, target } = plan, out: Problem[] = [];
  const buy = side === 1, above = buy ? 'above' : 'below', below = buy ? 'below' : 'above';
  const away = Math.max(1, Math.abs(from - stop));
  const spread = scene.book.asks[0].price - scene.book.bids[0].price;
  const other = buy ? scene.book.bids[0].price : scene.book.asks[0].price;

  if (scene.halted) {
    out.push({ id: 'halted', blocks: true, text: "Trading is halted, so this order can't go out. Your lines are saved, and you can send it when trading starts again." });
  }
  if (side * (from - stop) <= 0) {
    out.push({
      id: 'stop-side', blocks: true,
      text: `Your stop is ${above} your entry. When you ${buy ? 'buy' : 'sell short'}, it has to be ${below}.`,
      fix: { label: `Move it to ${price(from - side * away)}`, plan: { stop: from - side * away } },
    });
  } else if (plan.limit === undefined && side * (other - stop) <= 0) {
    out.push({
      id: 'stop-spread', blocks: true,
      text: `Your stop is between the two quotes (${price(scene.book.bids[0].price)} and ${price(scene.book.asks[0].price)}), so it would go off right away.`,
      fix: { label: `Move it to ${price(other - side * Math.max(2, spread))}`, plan: { stop: other - side * Math.max(2, spread) } },
    });
  }
  if (side * (target - from) <= 0) {
    out.push({
      id: 'target-side', blocks: true,
      text: `Your target is ${below} your entry. When you ${buy ? 'buy' : 'sell short'}, it has to be ${above}.`,
      fix: { label: `Move it to ${price(from + side * 2 * away)}`, plan: { target: from + side * 2 * away } },
    });
  }
  const blocked = out.some(p => p.blocks);
  if (!blocked && t.qty === 0) {
    if (scene.held.qty && t.loss > plan.risk) {
      out.push({ id: 'held', blocks: true, text: `The ${count(scene.held.qty)} shares you hold would already lose ${money(t.loss)} at this stop. Move the stop closer before you add more.` });
    } else if (t.limit === 'money') {
      out.push({ id: 'money', blocks: true, text: `You've used all ${money(scene.power)} of your buying power.` });
    } else {
      out.push({ id: 'too-small', blocks: true, text: `One share would lose more than ${money(plan.risk)} at this stop. Move the stop closer or risk more.` });
    }
  }
  if (!blocked && t.qty > 0) {
    if (t.limit === 'money') out.push({ id: 'money', blocks: false, text: `Your buying power covers ${count(t.qty)} shares, so you're risking ${money(t.loss)}, less than you said.` });
    if (t.limit === 'orders') out.push({ id: 'orders', blocks: false, text: `There are only enough orders nearby to get ${count(scene.held.qty + t.qty)} shares out. A bigger size could leave you stuck.` });
    if (t.gain < t.loss) out.push({ id: 'poor', blocks: false, text: `You'd risk ${money(t.loss)} to make ${money(t.gain)}. Move the target further out if that's not what you want.` });
  }
  return out;
}

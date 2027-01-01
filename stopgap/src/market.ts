// A made-up stock market, so the page has something to trade.
// The same seed always gives the same market. One step is one second.

import type { Book, Drop, Fill, Level, Side } from './engine.ts';

export interface Stock {
  name: string;
  /** Opening price in cents. */
  start: number;
  /** Usual distance between the two quotes, in cents. */
  spread: number;
  /** Shares resting at a typical price. */
  depth: number;
  /** Typical move in a second, in cents. */
  move: number;
  /** How rare an empty price is. Lower means rarer. */
  holes: number;
  /** Seconds between sudden jumps, on average. */
  jumpEvery: number;
}

export const STOCKS = {
  big: { name: 'Big stock', start: 18740, spread: 1, depth: 1800, move: 1.1, holes: -9, jumpEvery: 700 },
  mid: { name: 'Mid-size stock', start: 6420, spread: 2, depth: 500, move: 0.75, holes: -1.3, jumpEvery: 600 },
  small: { name: 'Small stock', start: 1875, spread: 3, depth: 220, move: 0.45, holes: -0.4, jumpEvery: 500 },
} satisfies Record<string, Stock>;
export type StockId = keyof typeof STOCKS;

/** Prices on each side that the market keeps track of. */
export const LEVELS = 80;
export const MINUTES_A_DAY = 390;
/** A new low is the lowest price in this many seconds. */
const LATELY = 900;
/** How many new lows (and new highs) the market remembers. */
export const REMEMBER = 200;

/** Random numbers that come out the same for the same seed. */
export function random(seed: number) {
  let s = seed >>> 0, spare: number | undefined;
  const next = () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const normal = () => {
    if (spare !== undefined) { const z = spare; spare = undefined; return z; }
    const r = Math.sqrt(-2 * Math.log(1 - next())), a = 2 * Math.PI * next();
    spare = r * Math.sin(a);
    return r * Math.cos(a);
  };
  return { next, normal };
}

/** Keeps the lowest number from the last `span` calls, in constant time per call on average. */
export class Lowest {
  private span: number;
  private now = 0;
  private line: { at: number; value: number }[] = [];
  constructor(span: number) { this.span = span; }

  /** How far `value` is below the lowest one so far, or 0. Then adds it. */
  beats(value: number): number {
    const before = this.line.length ? this.line[0].value : value;
    // Anything higher than the new number can never be the lowest again.
    while (this.line.length && this.line[this.line.length - 1].value >= value) this.line.pop();
    this.line.push({ at: this.now, value });
    this.now++;
    if (this.line[0].at <= this.now - 1 - this.span) this.line.shift();
    return Math.max(0, before - value);
  }
}

export interface Bar { open: number; high: number; low: number; close: number; volume: number }

export class Market {
  readonly stock: Stock;
  /** One bar a minute. The last one is still being drawn. */
  readonly bars: Bar[] = [];
  seconds = 0;
  halted = false;
  bid: number;
  ask: number;
  last: number;

  private rng: ReturnType<typeof random>;
  private fair: number;
  private heat = 0;
  private gap: number;
  private bidNoise = new Float64Array(LEVELS);
  private askNoise = new Float64Array(LEVELS);
  private bidSizes = new Float64Array(LEVELS);
  private askSizes = new Float64Array(LEVELS);
  /** Seconds since the orders were last worked out. */
  private stale = 0;
  private selling = 0;
  private buying = 0;
  private drops: Drop[] = [];
  private rises: Drop[] = [];
  private low = new Lowest(LATELY);
  private high = new Lowest(LATELY);
  private pulled = { bid: 1, ask: 1 };

  constructor(stock: Stock, seed: number, days = 0) {
    this.stock = stock;
    this.rng = random(seed);
    this.fair = stock.start;
    this.gap = stock.spread;
    this.bid = Math.floor(stock.start - stock.spread / 2);
    this.ask = this.bid + stock.spread;
    this.last = this.ask;
    const past = Math.round(days * MINUTES_A_DAY) * 60 || 1800;
    for (let i = 1; i <= past; i++) this.step(i < past);
  }

  /** Move one second ahead. The past goes faster, because it only works out the orders when something needs them. */
  step(past = false) {
    this.seconds++;
    if (this.halted) return this.draw(0);
    const { stock, rng } = this;
    this.heat = 0.9995 * this.heat + 0.012 * rng.normal();
    this.fair += stock.move * Math.exp(this.heat) * rng.normal() + 0.00001 * (stock.start - this.fair);
    if (rng.next() < 1 / stock.jumpEvery) this.fair += stock.move * 12 * rng.normal();
    if (rng.next() < 0.08) this.gap = Math.max(1, Math.round(stock.spread * (0.7 + 0.5 * Math.abs(rng.normal()))));

    const bid = Math.floor(this.fair - this.gap / 2), ask = bid + this.gap;
    const drop = this.bid - bid, rise = ask - this.ask;
    this.bid = bid; this.ask = ask;
    this.last = rng.next() < 0.5 ? bid : ask;
    const newLow = this.low.beats(bid), newHigh = this.high.beats(-ask);
    this.draw(Math.round(stock.depth * rng.next() * (1 + Math.abs(drop))));

    // Orders thin out on the side that's being hit.
    this.selling = 0.9 * this.selling + Math.max(0, drop);
    this.buying = 0.9 * this.buying + Math.max(0, rise);
    this.stale++;
    if (past && !newLow && !newHigh) return;
    this.fill(this.bidNoise, this.bidSizes, this.pulled.bid / (1 + 0.15 * this.selling));
    this.fill(this.askNoise, this.askSizes, this.pulled.ask / (1 + 0.15 * this.buying));
    this.stale = 0;
    for (const side of ['bid', 'ask'] as const) this.pulled[side] += 0.004 * (1 - this.pulled[side]);

    if (newLow > 0) this.remember(this.drops, newLow, this.bidSizes);
    if (newHigh > 0) this.remember(this.rises, newHigh, this.askSizes);
  }

  private draw(volume: number) {
    const minute = Math.floor((this.seconds - 1) / 60);
    let bar = this.bars[minute];
    if (!bar) this.bars[minute] = bar = { open: this.last, high: this.last, low: this.last, close: this.last, volume: 0 };
    bar.high = Math.max(bar.high, this.last);
    bar.low = Math.min(bar.low, this.last);
    bar.close = this.last;
    bar.volume += volume;
  }

  /** Each price keeps 90% of its noise every second, so after n seconds it keeps 0.9^n and the rest is new. */
  private fill(noise: Float64Array, sizes: Float64Array, thin: number) {
    const { depth, holes } = this.stock, keep = 0.9 ** this.stale, fresh = 0.8 * Math.sqrt(1 - keep * keep);
    for (let i = 0; i < LEVELS; i++) {
      noise[i] = keep * noise[i] + fresh * this.rng.normal();
      const size = noise[i] < holes && i > 0 ? 0 : depth * (1 + 0.03 * i) * Math.exp(noise[i]) * thin;
      sizes[i] = Math.max(i ? 0 : 10, Math.round(size / 10) * 10);
    }
  }

  private remember(list: Drop[], fresh: number, sizes: Float64Array) {
    list.push({ fresh, ladder: sizes.slice() });
    if (list.length > REMEMBER) list.shift();
  }

  get book(): Book {
    const bids: Level[] = [], asks: Level[] = [];
    for (let i = 0; i < LEVELS; i++) {
      if (this.bidSizes[i]) bids.push({ price: this.bid - i, size: this.bidSizes[i] });
      if (this.askSizes[i]) asks.push({ price: this.ask + i, size: this.askSizes[i] });
    }
    return { bids, asks };
  }

  /** The moves that could have hit your stop: new lows if you bought, new highs if you're short. */
  movesAgainst(side: Side): Drop[] {
    const list = side === 1 ? this.drops : this.rises, pulled = side === 1 ? this.pulled.bid : this.pulled.ask;
    // Before the first new low there's only the market as it is now.
    if (!list.length) return [{ fresh: 1, ladder: (side === 1 ? this.bidSizes : this.askSizes).slice() }];
    // If orders have just disappeared, don't count on the old ones being there.
    return pulled > 0.98 ? list : list.map(d => ({ fresh: d.fresh, ladder: Float64Array.from(d.ladder, n => Math.floor(n * pulled)) }));
  }

  /** Trade with the resting orders. They come back over the next few seconds. */
  take(side: Side, qty: number, limit?: number): Fill {
    const sizes = side === 1 ? this.askSizes : this.bidSizes, noise = side === 1 ? this.askNoise : this.bidNoise;
    const best = side === 1 ? this.ask : this.bid;
    let left = qty, value = 0, last = best;
    for (let i = 0; i < LEVELS && left > 0; i++) {
      const at = best + side * i;
      if (limit !== undefined && side * (at - limit) > 0) break;
      const got = Math.min(left, sizes[i]);
      if (!got) continue;
      left -= got; value += got * at; last = at;
      sizes[i] -= got;
      if (!sizes[i]) noise[i] = -2.5;
    }
    return { qty: qty - left, value, last, left };
  }

  /** Most of the resting orders on one side disappear, then slowly return. */
  pull(side: 'bid' | 'ask') {
    this.pulled[side] = 0.2;
  }
}

/** Bars of several minutes, made from the one-minute ones. */
export function group(bars: Bar[], minutes: number): Bar[] {
  if (minutes === 1) return bars;
  const out: Bar[] = [];
  for (let i = 0; i < bars.length; i += minutes) {
    const some = bars.slice(i, i + minutes);
    out.push({
      open: some[0].open, close: some[some.length - 1].close,
      high: Math.max(...some.map(b => b.high)), low: Math.min(...some.map(b => b.low)),
      volume: some.reduce((sum, b) => sum + b.volume, 0),
    });
  }
  return out;
}

/** The time of day for a minute of trading, 9:30 to 4:00. */
export function clock(minute: number, seconds?: number): string {
  const m = 570 + (minute % MINUTES_A_DAY), h = Math.floor(m / 60);
  const two = (n: number) => String(n).padStart(2, '0');
  return `${h > 12 ? h - 12 : h}:${two(m % 60)}` + (seconds === undefined ? '' : ':' + two(seconds));
}

// Your side of the market: the plan, the order, the shares you hold and how each trade ended.

import { count, fillTicket, money, price, walk, type Held, type Plan, type Side, type Ticket } from './engine.ts';
import { Market, clock } from './market.ts';

export interface Ended {
  why: 'stop' | 'target' | 'you';
  /** Cents made, or lost if it's negative. */
  made: number;
  /** What you said you were willing to lose. */
  risk: number;
  /** What the same trade would have made with the usual size. Missing if you added to it. */
  usual?: number;
}

export interface Note { at: string; text: string; tone: 'plain' | 'bad' }

export const POWER = 15_000_000;

export class Desk {
  market: Market;
  plan: Plan;
  held: Held = { qty: 0, value: 0 };
  /** An order waiting for its price. */
  waiting?: { qty: number; limit: number; side: Side };
  notes: Note[] = [];
  ended: Ended[] = [];
  /** The stop went off but not every share has been sold yet. */
  private leaving = false;
  private out = { qty: 0, value: 0 };
  private usual: Held = { qty: 0, value: 0 };

  constructor(market: Market, plan: Plan) {
    this.market = market;
    this.plan = plan;
  }

  get ticket(): Ticket {
    return fillTicket(this.plan, {
      book: this.market.book, drops: this.market.movesAgainst(this.plan.side),
      held: this.held, power: POWER, halted: this.market.halted,
    });
  }

  note(text: string, tone: Note['tone'] = 'plain') {
    const s = Math.max(0, this.market.seconds - 1);
    this.notes.unshift({ at: clock(Math.floor(s / 60), s % 60), text, tone });
  }

  /** Send what the ticket says. Gives back false when something blocks it. */
  send(): boolean {
    const t = this.ticket, block = t.problems.find(p => p.blocks);
    if (block) { this.note('Not sent. ' + block.text, 'bad'); return false; }
    if (this.waiting) this.cancel();
    const { side, limit } = this.plan, word = side === 1 ? 'Bought' : 'Sold short';
    if (!this.held.qty) {
      const into = walk(side === 1 ? this.market.book.asks : this.market.book.bids, t.usual.qty);
      this.usual = { qty: t.usual.qty, value: this.resting(limit) ? t.usual.qty * limit! : into.value + into.left * into.last };
    } else this.usual = { qty: 0, value: 0 };
    if (this.resting(limit)) {
      this.waiting = { qty: t.qty, limit: limit!, side };
      this.note(`Waiting to ${side === 1 ? 'buy' : 'sell short'} ${count(t.qty)} at ${price(limit!)}.`);
      return true;
    }
    const got = this.market.take(side, t.qty, limit);
    this.add(got.qty, got.value);
    this.note(`${word} ${count(got.qty)} at ${price(got.value / got.qty)}.`);
    if (got.left && limit !== undefined) {
      this.waiting = { qty: got.left, limit, side };
      this.note(`Waiting for ${count(got.left)} more at ${price(limit)}.`);
    }
    this.plan = { ...this.plan, limit: undefined };
    return true;
  }

  /** True when a limit is too far from the market to fill now. */
  private resting(limit?: number) {
    const quote = this.plan.side === 1 ? this.market.ask : this.market.bid;
    return limit !== undefined && this.plan.side * (quote - limit) > 0;
  }

  cancel() {
    if (!this.waiting) return;
    this.note(`Cancelled the order for ${count(this.waiting.qty)} at ${price(this.waiting.limit)}.`);
    this.waiting = undefined;
  }

  /** Get out of everything now. */
  close() {
    if (this.waiting) this.cancel();
    if (this.held.qty) this.leave('you');
  }

  step() {
    this.market.step();
    if (this.market.halted) return;
    const { bid, ask } = this.market, w = this.waiting;
    if (w && (w.side === 1 ? ask <= w.limit : bid >= w.limit)) {
      this.add(w.qty, w.qty * w.limit);
      this.note(`${w.side === 1 ? 'Bought' : 'Sold short'} ${count(w.qty)} at ${price(w.limit)}.`);
      this.waiting = undefined;
      this.plan = { ...this.plan, limit: undefined };
      return;
    }
    if (!this.held.qty) return;
    const { side, stop, target } = this.plan, now = side === 1 ? bid : ask;
    if (this.leaving || side * (now - stop) <= 0) this.leave('stop');
    else if (side * (now - target) >= 0) this.finish('target', this.held.qty * target, this.usual.qty * target);
  }

  private add(qty: number, value: number) {
    this.held = { qty: this.held.qty + qty, value: this.held.value + value };
  }

  private leave(why: 'stop' | 'you') {
    const { side } = this.plan, book = this.market.book;
    if (!this.leaving) {
      const with_ = walk(side === 1 ? book.bids : book.asks, this.usual.qty);
      this.usual.value -= with_.value + with_.left * with_.last;
    }
    const got = this.market.take(side === 1 ? -1 : 1, this.held.qty - this.out.qty);
    this.out = { qty: this.out.qty + got.qty, value: this.out.value + got.value };
    this.leaving = got.left > 0;
    if (!this.leaving) this.finish(why, this.out.value);
  }

  private finish(why: Ended['why'], value: number, usualOut = 0) {
    const { side, risk } = this.plan, { qty } = this.held;
    const made = side * (value - this.held.value);
    this.ended.push({ why, made, risk, usual: this.usual.qty ? side * (usualOut - this.usual.value) : undefined });
    const at = price(value / qty);
    const how = why === 'stop' ? `Stopped out of ${count(qty)} at ${at}.` : why === 'target' ? `Target hit. Out of ${count(qty)} at ${at}.` : `Closed ${count(qty)} at ${at}.`;
    this.note(`${how} You ${made < 0 ? 'lost' : 'made'} ${money(Math.abs(made))}.`, made < 0 ? 'bad' : 'plain');
    this.held = { qty: 0, value: 0 };
    this.out = { qty: 0, value: 0 };
    this.usual = { qty: 0, value: 0 };
    this.leaving = false;
    this.waiting = undefined;
  }
}

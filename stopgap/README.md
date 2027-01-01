# Stopgap

**[Try it](https://jaydonchua8.github.io/stopgap/)**

A trade ticket that picks your size from the price you'd really get out at, not the price on your stop.

![The chart with an entry, a target and a stop. Red pencil marks under the stop show where the order would have filled, and the ticket next to it says to buy 1,436 shares.](shot.png)

The usual way to size a trade is to divide what you're willing to lose by the distance to your stop. That only works if you get out exactly at your stop. The price can jump past it, and your own order uses up the best prices as it fills, so you usually lose more than you planned.

## Does it work?

These are 12,330 simulated trades that hit their stop. Each one was supposed to lose $500.

| Stock | Usual size, average loss | Stopgap, average loss | Usual size, worst 1 in 20 | Stopgap, worst 1 in 20 |
|---|---|---|---|---|
| Big, easy to trade | $516 | $500 | $561 | $535 |
| Mid-size | $567 | $500 | $706 | $557 |
| Small, hard to trade | $836 | $502 | $1,485 | $588 |

Across four runs with different seeds, Stopgap's average stayed within $2 of $500 for every stock. The market is made up, so this checks the math. It doesn't tell you what a real stock would do.

## How it works

1. It remembers the last 200 times the price made a new low, and the orders that were left right after each one.
2. It pretends your stop went off during each of them and sells your shares into what was left. A drop that went through five new prices counts five times, because your stop could have been at any of them.
3. The average of those is what you'd lose. That number only goes up with size, so a binary search finds the biggest size that still fits your limit.

If you already hold shares, they go out at the same stop, so they count too. When the price goes your way and you move the stop up, the ticket shows how many more shares fit.

**Why new lows and not every drop.** The first version counted every drop, and a test showed it guessing 1.4 cents past the stop when the real answer was 2.6. A stop sits under where the price has been lately, so only a new low can reach it. With only those, the guess for orders of 800 to 3,000 shares came within 5% of what stops really got in all three stocks.

## The page

- Drag the entry, stop and target on the chart, type them, or use the arrow keys. They stay put when you switch between 1, 5 and 15 minute bars.
- An order that can't go out says why before you send it. When there's a clear fix, there's a button for it.
- Drag across the chart to measure a move.
- It remembers your stock, risk, bars and lines.
- Price is drawn in ink and your trade is drawn in pencil. Blue is your plan, and red only ever means money you'd lose.

Everyone starts in the same market, at a spot where the first buy gets stopped out, because that's the part worth seeing. Add `?seed=7` to the address for a different one.

## What it leaves out

Fees, hidden orders, gaps overnight, and everyone else reacting to your order.

## Run it

It's TypeScript with no packages. The tests need Node 22.18 or newer.

```
tsc                            # builds src into js
node --test test/*.test.ts     # 21 tests, one of them tries every size by brute force
python3 test/page_test.py      # drives the page in a real browser, needs Playwright
node src/study.ts > study.json # runs the trades in the table again, takes about a minute
```

| File | What's in it |
|---|---|
| `src/engine.ts` | The sizing math and the checks. No page code |
| `src/market.ts` | The made-up market |
| `src/desk.ts` | Orders, the shares you hold, and how each trade ended |
| `src/app.ts` | The page |
| `src/study.ts` | The trades behind the table |

Built with Claude Code. The font is [Recursive](https://github.com/arrowtype/recursive), under the license in `fonts/OFL.txt`. Nothing here is trading advice.

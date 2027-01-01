// Opens the same trades twice, once with the usual size and once with Stopgap's,
// and looks at what the stopped ones really lost. Run it with: node src/study.ts > study.json
import { entryLevels, sizeForRisk, usualSize, walk } from './engine.js';
import { Market, STOCKS, random } from './market.js';
const RISK = 50_000, EVERY = 200, TRADES = 6000, GIVE_UP = 6 * 3600;
const proc = globalThis.process;
const seed = Number(proc.argv[2] ?? 2027);
const report = {};
for (const id of Object.keys(STOCKS)) {
    const market = new Market(STOCKS[id], seed), rng = random(seed + 1);
    let open = [], started = 0;
    const lost = [[], []];
    while (started < TRADES || open.length) {
        market.step();
        for (const t of open) {
            const now = t.side === 1 ? market.bid : market.ask;
            if (!t.leaving && t.side * (now - t.target) >= 0) {
                t.until = 0;
                continue;
            }
            if (!t.leaving && t.side * (now - t.stop) > 0) {
                if (market.seconds > t.until)
                    t.until = 0;
                continue;
            }
            // The stop went off. Each size sells into the same orders, as if the other one wasn't there.
            t.leaving = true;
            const levels = t.side === 1 ? market.book.bids : market.book.asks;
            for (const s of t.sizes) {
                const fill = walk(levels, s.qty - s.out);
                s.out += fill.qty;
                s.got += fill.value;
            }
            if (t.sizes.every(s => s.out === s.qty)) {
                t.sizes.forEach((s, k) => lost[k].push((t.side * (s.paid - s.got)) / RISK));
                t.until = 0;
            }
        }
        open = open.filter(t => t.until);
        if (started < TRADES && market.seconds % EVERY === 0) {
            const side = rng.next() < 0.5 ? 1 : -1;
            const quarter = STOCKS[id].move * 30; // about what the price moves in 15 minutes
            const away = Math.max(market.ask - market.bid + 3, Math.round(quarter * (0.7 + 2.3 * rng.next())));
            const book = market.book, quote = side === 1 ? market.ask : market.bid, stop = quote - side * away;
            const entry = entryLevels(side, book);
            const mine = sizeForRisk(side, entry, stop, market.movesAgainst(side), RISK), usual = usualSize(RISK, quote, stop);
            const into = [usual, mine.qty].map(qty => walk(entry, qty));
            if (into.some(f => f.left || !f.qty))
                continue;
            open.push({ side, stop, target: quote + side * 2 * away, until: market.seconds + GIVE_UP, leaving: false, sizes: into.map(f => ({ qty: f.qty, paid: f.value, out: 0, got: 0 })) });
            started++;
        }
    }
    const sum = (v) => {
        const s = [...v].sort((a, b) => a - b), at = (q) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
        return { mean: v.reduce((a, b) => a + b, 0) / v.length, median: at(0.5), worst5: at(0.95), over: v.filter(x => x > 1.05).length / v.length };
    };
    const pick = Array.from({ length: 160 }, (_, i) => Math.floor((i * lost[0].length) / 160));
    report[id] = {
        stopped: lost[0].length, usual: sum(lost[0]), stopgap: sum(lost[1]),
        dots: { usual: pick.map(i => +lost[0][i].toFixed(3)), stopgap: pick.map(i => +lost[1][i].toFixed(3)) },
    };
}
console.log(JSON.stringify({ seed, risk: RISK, stocks: report }));

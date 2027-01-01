// The page: draws the chart, moves the lines, and keeps the ticket up to date.
import { count, money, price } from './engine.js';
import { MINUTES_A_DAY, Market, STOCKS, clock, group, random } from './market.js';
import { Desk, POWER } from './desk.js';
import { showStudy } from './study-view.js';
// Everyone starts in the same market. Add ?seed=7 to the address for a different one.
const SEED = Number(new URLSearchParams(location.search).get('seed')) || 338, DAYS = 5;
const PRESETS = [10_000, 25_000, 50_000, 100_000];
const el = (id) => document.getElementById(id);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const KEY = 'stopgap';
const saved = { stock: 'small', minutes: 1, speed: 10, risk: 50_000, plans: {} };
try {
    const old = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    if (old.stock in STOCKS)
        Object.assign(saved, old);
}
catch { /* a full or blocked store only means nothing is remembered */ }
function save() {
    saved.plans[saved.stock] = desk.plan;
    saved.risk = desk.plan.risk;
    try {
        localStorage.setItem(KEY, JSON.stringify(saved));
    }
    catch { /* same */ }
}
// One desk per stock, so switching back finds everything where you left it
const desks = {};
function open(id) {
    const market = new Market(STOCKS[id], SEED, DAYS);
    const fresh = freshPlan(market, 1);
    const made = new Desk(market, { ...fresh, ...saved.plans[id] });
    if (made.ticket.problems.some(p => p.blocks))
        made.plan = fresh;
    return made;
}
function freshPlan(market, side) {
    const from = side === 1 ? market.ask : market.bid, away = Math.round(market.stock.move * 60);
    return { side, stop: from - side * away, target: from + side * Math.round(away * 2.4), risk: saved.risk };
}
let desk = desks[saved.stock] = open(saved.stock);
let ticket = desk.ticket;
let speed = saved.speed || 10, paused = !saved.speed, skipping = false;
let dirty = true, refreshAt = 0;
function change(next) {
    desk.plan = { ...desk.plan, ...next };
    refresh();
    save();
}
function refresh() {
    ticket = desk.ticket;
    refreshAt = performance.now() + 250;
    dirty = true;
    drawTicket();
}
// Buttons
function group_(id, items, now, pick) {
    const box = el(id);
    box.append(...items.map(([value, label]) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.dataset.value = value;
        // After a mouse click, let go of the button so Enter and Space reach the page again.
        b.onclick = e => { pick(value); mark(); if (e.detail)
            b.blur(); };
        return b;
    }));
    const mark = () => box.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.value === now())));
    mark();
    return mark;
}
group_('stocks', Object.entries(STOCKS).map(([id, s]) => [id, s.name]), () => saved.stock, id => {
    const risk = desk.plan.risk;
    saved.stock = id;
    skipping = false;
    desk = desks[saved.stock] ??= open(saved.stock);
    desk.plan = { ...desk.plan, risk };
    view = undefined;
    refresh();
    save();
});
group_('frames', [['1', '1 min'], ['5', '5 min'], ['15', '15 min']], () => String(saved.minutes), m => {
    saved.minutes = Number(m);
    view = undefined;
    dirty = true;
    save();
});
const markSpeed = group_('speeds', [['0', 'Pause'], ['1', '1x'], ['10', '10x'], ['60', '60x']], () => String(paused ? 0 : speed), s => setSpeed(Number(s)));
function setSpeed(s) {
    paused = s === 0;
    if (s)
        speed = s;
    skipping = false;
    saved.speed = s;
    markSpeed();
    save();
}
const markRisk = group_('presets', PRESETS.map(p => [String(p), money(p)]), () => String(desk.plan.risk), p => change({ risk: Number(p) }));
for (const b of el('sides').querySelectorAll('button'))
    b.onclick = e => { setSide(Number(b.dataset.side)); if (e.detail)
        b.blur(); };
function setSide(side) {
    if (side === desk.plan.side || desk.held.qty || desk.waiting)
        return;
    // Flip the lines around the entry, so the distances stay the same.
    const { stop, target, limit } = desk.plan, { bid, ask } = desk.market;
    const from = limit ?? (side === 1 ? bid : ask), to = limit ?? (side === 1 ? ask : bid);
    change({ side, stop: to + from - stop, target: to + from - target });
}
// Typing prices
const inputs = { entry: el('in-entry'), stop: el('in-stop'), target: el('in-target'), risk: el('in-risk') };
const cents = (text) => { const n = Number(text.replace(/[$,\s]/g, '')); return text.trim() && Number.isFinite(n) && n > 0 ? Math.round(n * 100) : undefined; };
for (const [name, input] of Object.entries(inputs)) {
    const take = () => {
        const value = cents(input.value);
        if (name === 'entry')
            change({ limit: desk.held.qty ? undefined : value });
        else if (value)
            change(name === 'risk' ? { risk: value } : { [name]: value });
        input.blur();
        drawTicket();
    };
    input.onchange = take;
    input.onkeydown = e => {
        if (e.key === 'Enter') {
            e.preventDefault();
            take();
        }
        else if (name !== 'risk' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
            e.preventDefault();
            nudge(name, (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
            input.value = (lineAt(name) / 100).toFixed(2);
        }
    };
}
el('ticket').addEventListener('submit', e => { e.preventDefault(); send(); });
function send() {
    el('ended').hidden = true;
    desk.send();
    refresh();
    drawLog();
    save();
}
el('close').onclick = () => { if (desk.waiting && !desk.held.qty)
    desk.cancel();
else
    desk.close(); after(); };
el('skip').onclick = () => { skipping = !skipping; drawTicket(); };
el('tries').addEventListener('click', e => {
    const button = e.target.closest('[data-try]'), what = button?.dataset.try;
    if (e.detail)
        button?.blur();
    const { plan, market } = desk, from = plan.limit ?? (plan.side === 1 ? market.ask : market.bid);
    if (what === 'side')
        change({ stop: from + plan.side * Math.round(market.stock.move * 25) });
    if (what === 'huge')
        change({ risk: 5_000_000 });
    if (what === 'halt') {
        market.halted = !market.halted;
        desk.note(market.halted ? 'Trading halted.' : 'Trading started again.');
        drawLog();
        refresh();
    }
    if (what === 'pull') {
        market.pull(plan.side === 1 ? 'bid' : 'ask');
        desk.note(plan.side === 1 ? 'Most of the buyers left. They come back slowly.' : 'Most of the sellers left. They come back slowly.');
        drawLog();
        refresh();
    }
});
addEventListener('keydown', e => {
    const at = e.target;
    if (e.metaKey || e.ctrlKey || e.altKey || at.closest('input'))
        return;
    const key = e.key.toLowerCase(), onButton = at.closest('button, a');
    if (key === 'b')
        setSide(1);
    else if (key === 's')
        setSide(-1);
    else if (key >= '1' && key <= '4') {
        change({ risk: PRESETS[Number(key) - 1] });
    }
    else if (key === 'x') {
        desk.close();
        after();
    }
    else if (key === ' ' && !onButton) {
        e.preventDefault();
        setSpeed(paused ? speed : 0);
    }
    else if (key === 'enter' && !onButton) {
        e.preventDefault();
        send();
    }
});
const canvas = el('canvas'), ctx = canvas.getContext('2d');
const sheet = el('sheet'), lines = { entry: el('entry'), stop: el('stop'), target: el('target') }, likely = el('likely'), read = el('read');
let size = { w: 0, h: 0 };
let view;
let dragging;
let measure;
let hover;
const AXIS = 58, FOOT = 24;
const css = getComputedStyle(document.documentElement);
const color = (name) => css.getPropertyValue(name).trim();
const INK = color('--ink'), SOFT = color('--ink-soft'), GRID = color('--grid'), RULE = color('--rule'), RED = color('--red'), BLUE = color('--blue'), SHEET = color('--sheet');
const quoteNow = () => (desk.plan.side === 1 ? desk.market.ask : desk.market.bid);
function lineAt(line) {
    if (line !== 'entry')
        return desk.plan[line];
    if (desk.held.qty)
        return desk.held.value / desk.held.qty;
    return desk.waiting?.limit ?? desk.plan.limit ?? quoteNow();
}
function nudge(line, by) {
    if (line === 'entry') {
        if (!desk.held.qty && !desk.waiting)
            change({ limit: Math.round(lineAt(line)) + by });
    }
    else
        change({ [line]: desk.plan[line] + by });
}
const plotW = () => size.w - AXIS, plotH = () => size.h - FOOT;
const toY = (p) => ((view.high - p) / (view.high - view.low)) * plotH();
const toPrice = (y) => view.high - (y / plotH()) * (view.high - view.low);
new ResizeObserver(() => {
    const r = sheet.getBoundingClientRect(), dpr = Math.min(3, devicePixelRatio || 1);
    size = { w: r.width, h: r.height };
    canvas.width = Math.round(r.width * dpr);
    canvas.height = Math.round(r.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    dirty = true;
}).observe(sheet);
/** The bars on screen, and where the first one starts in minutes. */
function visible() {
    const m = saved.minutes, all = desk.market.bars, pitch = size.w < 600 ? 7 : 9;
    const room = Math.max(84, plotW() * 0.17), fit = Math.floor((plotW() - room) / pitch);
    const total = Math.ceil(all.length / m), first = Math.max(0, total - fit);
    const bars = group(all.slice(first * m), m);
    return { bars, first: first * m, pitch, room, x: (i) => plotW() - room - (bars.length - i - 0.5) * pitch };
}
/** Keep the lines and the bars in view without jumping around. */
function aim(bars) {
    let low = Infinity, high = -Infinity;
    for (const b of bars) {
        low = Math.min(low, b.low);
        high = Math.max(high, b.high);
    }
    const mid = quoteNow(), reach = Math.max(desk.market.stock.move * 220, (high - low) * 1.2);
    for (const p of [desk.plan.stop, desk.plan.target, lineAt('entry'), ticket.avgOut]) {
        if (Math.abs(p - mid) < reach) {
            low = Math.min(low, p);
            high = Math.max(high, p);
        }
    }
    const pad = (high - low) * 0.09 + 2;
    low -= pad;
    high += pad;
    if (!view) {
        view = { low, high };
        return;
    }
    if (dragging || measure)
        return;
    const step = calm.matches ? 1 : 0.14, tall = view.high - view.low;
    // Only move when something has left the picture, or there's a lot of empty room.
    const out = low < view.low + pad * 0.3 || high > view.high - pad * 0.3, loose = high - low < tall * 0.72;
    if (!out && !loose)
        return;
    view.low += (low - view.low) * step;
    view.high += (high - view.high) * step;
    dirty = true;
}
const NICE = [1, 2, 5, 10, 25, 50, 100, 250, 500, 1000, 2500];
const TIMES = [5, 10, 15, 30, 60, 120, MINUTES_A_DAY, MINUTES_A_DAY * 2];
function drawChart() {
    const { bars, first, pitch, room, x } = visible(), W = plotW(), H = plotH();
    aim(bars);
    const v = view, perCent = H / (v.high - v.low);
    ctx.clearRect(0, 0, size.w, size.h);
    ctx.font = '12px "Recursive Digits", monospace';
    // Graph paper. Every line is a real price or a real time.
    const minor = NICE.find(n => n * perCent >= 11) ?? 5000, major = NICE.find(n => n > minor && n * perCent >= 46) ?? minor * 5;
    ctx.lineWidth = 1;
    const flat = (p, stroke) => { const y = Math.round(toY(p)) + 0.5; ctx.strokeStyle = stroke; ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); };
    for (let p = Math.ceil(v.low / minor) * minor; p < v.high; p += minor)
        if (p % major)
            flat(p, GRID);
    const every = TIMES.find(t => (t / saved.minutes) * pitch >= 74 && t >= saved.minutes) ?? MINUTES_A_DAY * 5;
    const upright = (at, stroke) => { const X = Math.round(at) + 0.5; ctx.strokeStyle = stroke; ctx.beginPath(); ctx.moveTo(X, 0); ctx.lineTo(X, H); ctx.stroke(); };
    const startOf = (minute) => x((minute - first) / saved.minutes) - pitch / 2;
    const small = every / 5 >= saved.minutes ? every / 5 : saved.minutes;
    for (let t = Math.ceil(first / small) * small; startOf(t) < W; t += small)
        if (t % every)
            upright(startOf(t), GRID);
    ctx.fillStyle = SOFT;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    for (let t = Math.ceil(first / every) * every; startOf(t) < W; t += every) {
        const X = startOf(t);
        upright(X, RULE);
        if (X > 24 && X < W - 20)
            ctx.fillText(clock(t), X, H + FOOT / 2 + 1);
    }
    ctx.textAlign = 'left';
    const tagged = [desk.plan.stop, desk.plan.target, lineAt('entry'), ticket.avgOut].map(toY);
    for (let p = Math.ceil(v.low / major) * major; p < v.high; p += major) {
        flat(p, RULE);
        const y = toY(p);
        if (y > 8 && y < H - 6 && tagged.every(at => Math.abs(at - y) > 17))
            ctx.fillText((p / 100).toFixed(2), W + 9, y);
    }
    // Orders waiting at each price
    const { bids, asks } = desk.market.book, widest = Math.max(...bids.slice(0, 40).map(l => l.size), ...asks.slice(0, 40).map(l => l.size));
    ctx.fillStyle = INK;
    ctx.globalAlpha = 0.17;
    for (const l of [...bids, ...asks]) {
        const y = toY(l.price);
        if (y < 0 || y > H)
            continue;
        const wide = Math.min(1, l.size / widest) * (room - 26);
        ctx.fillRect(W - wide, y - Math.max(1, perCent - 1) / 2, wide, Math.max(1, perCent - 1));
    }
    ctx.globalAlpha = 1;
    // The market, in ink. Hollow went up, solid went down.
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    const body = Math.max(3, Math.round(pitch * 0.62));
    bars.forEach((b, i) => {
        const X = Math.round(x(i)) + 0.5, top = toY(Math.max(b.open, b.close)), bottom = toY(Math.min(b.open, b.close));
        ctx.beginPath();
        ctx.moveTo(X, toY(b.high));
        ctx.lineTo(X, top);
        ctx.moveTo(X, bottom);
        ctx.lineTo(X, toY(b.low));
        ctx.stroke();
        const tall = Math.max(1, bottom - top);
        ctx.fillStyle = b.close >= b.open ? SHEET : INK;
        ctx.fillRect(X - body / 2, top, body, tall);
        ctx.strokeRect(X - body / 2, top, body, tall);
    });
    const last = x(bars.length - 1), now = Math.round(toY(desk.market.last)) + 0.5;
    ctx.setLineDash([2, 4]);
    ctx.globalAlpha = 0.6;
    ctx.beginPath();
    ctx.moveTo(last, now);
    ctx.lineTo(W, now);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.globalAlpha = 1;
    drawMarks(W);
    drawMeasure(W, H, pitch);
}
/** One pencil mark for each new low: how far past the stop your order would have filled. */
const jitter = (() => { const r = random(5); return Array.from({ length: 400 }, () => [r.next(), r.next()]); })();
function drawMarks(W) {
    const stop = toY(desk.plan.stop), { outs } = ticket;
    if (!outs.length || !(ticket.qty + desk.held.qty))
        return;
    ctx.strokeStyle = RED;
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.15;
    ctx.globalAlpha = 0.62;
    const gap = (W - 10) / outs.length;
    ctx.beginPath();
    outs.forEach((p, i) => {
        const X = 5 + (i + 0.15 + 0.7 * jitter[i][0]) * gap, far = toY(p) - stop;
        const start = stop + Math.sign(far || 1) * (0.5 + 1.5 * jitter[i][1]), end = stop + far;
        ctx.moveTo(X, start);
        ctx.lineTo(X - Math.abs(far) * (0.16 + 0.1 * jitter[i][1]), end);
    });
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.lineCap = 'butt';
}
function drawMeasure(W, H, pitch) {
    const box = measure;
    if (box) {
        const { x, y, x2, y2 } = box;
        ctx.fillStyle = BLUE;
        ctx.globalAlpha = 0.1;
        ctx.fillRect(x, y, x2 - x, y2 - y);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = BLUE;
        ctx.lineWidth = 1;
        ctx.strokeRect(x, y, x2 - x, y2 - y);
        const from = toPrice(y), to = toPrice(y2), n = Math.round(Math.abs(x2 - x) / pitch), up = to - from;
        show(`${up < 0 ? '-' : '+'}${price(Math.abs(up))} (${((up / from) * 100).toFixed(1)}%) in ${n} bar${n === 1 ? '' : 's'}`, x2, y2);
    }
    else if (hover && hover.x < W && hover.y < H && !dragging) {
        ctx.strokeStyle = SOFT;
        ctx.setLineDash([1, 3]);
        ctx.beginPath();
        ctx.moveTo(0, hover.y);
        ctx.lineTo(W, hover.y);
        ctx.moveTo(hover.x, 0);
        ctx.lineTo(hover.x, H);
        ctx.stroke();
        ctx.setLineDash([]);
        show(price(toPrice(hover.y)), hover.x, hover.y);
    }
    else
        read.hidden = true;
}
function show(text, x, y) {
    read.hidden = false;
    read.textContent = text;
    const wide = read.offsetWidth;
    read.style.transform = `translate(${Math.min(Math.max(4, x + 12), plotW() - wide - 4)}px, ${Math.max(4, y - 30)}px)`;
}
function drawLines() {
    const { plan, held, waiting } = desk, buy = plan.side === 1, all = held.qty + ticket.qty, wide = size.w > 620;
    const words = {
        target: all ? `Target${wide ? `, make ${money(ticket.gain)}` : ''}` : 'Target',
        stop: all ? `Stop${wide ? `, lose about ${money(ticket.loss)}` : ''}` : 'Stop',
        entry: held.qty ? `You hold ${count(held.qty)}` : waiting ? `Waiting to ${buy ? 'buy' : 'sell'} ${count(waiting.qty)}` : `${buy ? 'Buy' : 'Sell'}${ticket.qty ? ' ' + count(ticket.qty) : ''}${plan.limit === undefined ? ' now' : ''}`,
    };
    for (const name of ['target', 'entry', 'stop']) {
        const line = lines[name], p = lineAt(name), y = Math.max(0, Math.min(plotH(), toY(p)));
        line.style.transform = `translateY(${y.toFixed(1)}px)`;
        line.classList.toggle('off', Math.abs(toY(p) - y) > 1);
        put(line.children[0], words[name]);
        put(line.children[1], (p / 100).toFixed(2));
        line.setAttribute('aria-valuenow', (p / 100).toFixed(2));
        line.setAttribute('aria-valuetext', `${price(p)}. ${words[name]}`);
    }
    const fixed = Boolean(held.qty || waiting);
    lines.entry.classList.toggle('fixed', fixed);
    lines.entry.setAttribute('aria-disabled', String(fixed));
    // The words go on the outside of each line, away from the red marks.
    lines.stop.classList.toggle('over', buy);
    lines.target.classList.toggle('over', buy);
    lines.entry.classList.add('over');
    likely.hidden = !all;
    if (all) {
        const at = toY(ticket.avgOut), stop = toY(plan.stop), gap = 21;
        likely.style.transform = `translateY(${at.toFixed(1)}px)`;
        const tag = likely.firstElementChild;
        tag.style.transform = `translateY(${(buy ? Math.max(0, stop + gap - at) : Math.min(0, stop - gap - at)).toFixed(1)}px)`;
        put(tag, (ticket.avgOut / 100).toFixed(2));
    }
}
function put(node, text) { if (node.textContent !== text)
    node.textContent = text; }
for (const name of ['target', 'entry', 'stop']) {
    const line = lines[name];
    line.onpointerdown = e => {
        if (e.button || (name === 'entry' && (desk.held.qty || desk.waiting)))
            return;
        e.preventDefault();
        line.focus({ preventScroll: true });
        line.setPointerCapture(e.pointerId);
        dragging = name;
        line.classList.add('held');
        hover = undefined;
        const grab = e.clientY - sheet.getBoundingClientRect().top - toY(lineAt(name));
        line.onpointermove = m => {
            const y = Math.max(0, Math.min(plotH(), m.clientY - sheet.getBoundingClientRect().top - grab));
            change({ [name === 'entry' ? 'limit' : name]: Math.max(1, Math.round(toPrice(y))) });
        };
    };
    line.onpointerup = line.onpointercancel = () => { dragging = undefined; line.onpointermove = null; line.classList.remove('held'); dirty = true; };
    line.onkeydown = e => {
        const by = { ArrowUp: 1, ArrowDown: -1, PageUp: 10, PageDown: -10 }[e.key];
        if (!by)
            return;
        e.preventDefault();
        nudge(name, by * (e.shiftKey ? 10 : 1));
    };
    line.ondblclick = () => { if (name === 'entry' && !desk.held.qty && !desk.waiting)
        change({ limit: undefined }); };
}
canvas.onpointerdown = e => {
    if (e.pointerType === 'touch' || e.button)
        return;
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (x > plotW() || y > plotH())
        return;
    canvas.setPointerCapture(e.pointerId);
    measure = { x, y, x2: x, y2: y };
};
canvas.onpointermove = e => {
    if (e.pointerType === 'touch')
        return;
    const r = canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    if (measure) {
        measure.x2 = Math.max(0, Math.min(plotW(), x));
        measure.y2 = Math.max(0, Math.min(plotH(), y));
    }
    hover = { x, y };
    dirty = true;
};
canvas.onpointerup = canvas.onpointercancel = () => { measure = undefined; dirty = true; };
canvas.onpointerleave = () => { hover = undefined; dirty = true; };
// The ticket
function drawTicket() {
    const { plan, held, waiting, market } = desk, buy = plan.side === 1;
    // Once you hold a full size there's no point offering you three more shares.
    const full = held.qty > 0 && ticket.qty < held.qty * 0.05;
    const problems = full ? ticket.problems.filter(p => p.id === 'halted') : ticket.problems, blocked = problems.some(p => p.blocks);
    for (const b of el('sides').querySelectorAll('button')) {
        b.setAttribute('aria-pressed', String(Number(b.dataset.side) === plan.side));
        b.disabled = Boolean(held.qty || waiting) && Number(b.dataset.side) !== plan.side;
    }
    const fill = (input, text) => { if (document.activeElement !== input)
        input.value = text; };
    fill(inputs.entry, held.qty || waiting || plan.limit !== undefined ? (lineAt('entry') / 100).toFixed(2) : '');
    inputs.entry.disabled = Boolean(held.qty || waiting);
    fill(inputs.stop, (plan.stop / 100).toFixed(2));
    fill(inputs.target, (plan.target / 100).toFixed(2));
    fill(inputs.risk, money(plan.risk));
    markRisk();
    const all = held.qty + ticket.qty;
    put(el('size'), full ? 'Full size' : `${count(ticket.qty)} ${held.qty ? 'more' : ticket.qty === 1 ? 'share' : 'shares'}`);
    el('size').classList.toggle('none', full || !ticket.qty);
    put(el('lose'), full ? `Your ${count(held.qty)} shares would lose about ${money(ticket.loss)} at the stop. If the price goes your way, move the stop ${buy ? 'up' : 'down'} and there's room for more.` : !all ? 'Nothing to send yet.' : `You'd get out near ${price(ticket.avgOut)} and lose about ${money(ticket.loss)}${held.qty ? ' on everything you hold' : ''}.`);
    const { usual } = ticket, compare = Boolean(ticket.qty && usual.qty && !held.qty);
    el('versus').hidden = !compare;
    if (compare) {
        const top = Math.max(plan.risk * 1.15, usual.loss), pc = (n) => `${((n / top) * 100).toFixed(1)}%`;
        const box = el('versus').style;
        box.setProperty('--plan', pc(plan.risk));
        box.setProperty('--mine', pc(ticket.loss));
        box.setProperty('--usual', pc(usual.loss));
        put(el('v-mine'), money(ticket.loss));
        put(el('v-usual'), money(usual.loss));
        const over = usual.loss - plan.risk;
        put(el('v-why'), over > plan.risk * 0.01
            ? `The usual math says ${count(usual.qty)} shares. You'd really lose ${money(usual.loss)}, which is ${money(over)} more than you wanted.`
            : `The usual math says ${count(usual.qty)} shares. This stock is easy to get out of, so there's hardly a difference.`);
    }
    drawProblems(problems);
    const button = el('send');
    put(button, blocked ? "Can't send this yet" : held.qty ? `${buy ? 'Buy' : 'Sell short'} ${count(ticket.qty)} more` : `${buy ? 'Buy' : 'Sell short'} ${count(ticket.qty)} share${ticket.qty === 1 ? '' : 's'}`);
    button.classList.toggle('blocked', blocked);
    button.hidden = Boolean(waiting) || full;
    el('holding').hidden = !held.qty && !waiting;
    if (held.qty) {
        const now = plan.side * (held.qty * (buy ? market.bid : market.ask) - held.value);
        put(el('hold'), `You hold ${count(held.qty)} ${buy ? 'from' : 'short from'} ${price(held.value / held.qty)}. ${now < 0 ? 'Down' : 'Up'} ${money(Math.abs(now))} right now.`);
    }
    else if (waiting)
        put(el('hold'), `Waiting to ${buy ? 'buy' : 'sell short'} ${count(waiting.qty)} at ${price(waiting.limit)}.`);
    put(el('close'), held.qty ? 'Close now' : 'Cancel the order');
    put(el('skip'), skipping ? 'Stop skipping' : held.qty ? 'Skip ahead to the exit' : 'Skip ahead');
    put(el('pull'), `Make the ${buy ? 'buyers' : 'sellers'} disappear`);
    put(el('which'), buy ? 'a new low' : 'a new high');
    put(el('halt'), market.halted ? 'Start trading again' : 'Halt trading');
}
let shown = '';
function drawProblems(problems) {
    const key = problems.map(p => p.id + p.text + (p.fix?.label ?? '')).join('|');
    if (key === shown)
        return;
    shown = key;
    el('problems').replaceChildren(...problems.map(p => {
        const line = document.createElement('p');
        line.className = p.blocks ? 'stops' : 'warns';
        line.append(p.text);
        if (p.fix) {
            const b = document.createElement('button');
            b.type = 'button';
            b.textContent = p.fix.label;
            b.onclick = () => change(p.fix.plan);
            line.append(' ', b);
        }
        return line;
    }));
}
function drawLog() {
    const notes = desk.notes.slice(0, 7);
    el('log').replaceChildren(...(notes.length ? notes : [{ at: '', text: 'Nothing yet. Send an order and it shows up here.', tone: 'plain' }]).map(n => {
        const li = document.createElement('li'), at = document.createElement('time');
        at.textContent = n.at;
        li.className = n.tone;
        li.append(at, ' ' + n.text);
        return li;
    }));
}
const counted = new WeakMap();
/** Runs after anything that could have ended a trade. */
function after() {
    const before = counted.get(desk) ?? 0, end = desk.ended.at(-1);
    if (desk.ended.length > before && end) {
        counted.set(desk, desk.ended.length);
        skipping = false;
        const box = el('ended'), p = document.createElement('p'), did = end.made < 0 ? 'lost' : 'made';
        const first = end.why === 'stop' ? 'Your stop got hit.' : end.why === 'target' ? 'Your target got hit.' : 'You closed it.';
        p.textContent = `${first} You ${did} ${money(Math.abs(end.made))}${end.made < 0 ? `, and you were ready to lose ${money(end.risk)}` : ''}.`;
        if (end.why === 'stop' && end.usual !== undefined && end.usual < end.made)
            p.textContent += ` The usual size would have lost ${money(-end.usual)}.`;
        box.replaceChildren(p);
        box.hidden = false;
        desk.plan = { ...freshPlan(desk.market, desk.plan.side), risk: desk.plan.risk };
    }
    drawLog();
    refresh();
    save();
}
// Time
let owed = 0, then = performance.now(), notes = desk.notes.length;
function frame(now) {
    const passed = Math.min(0.1, (now - then) / 1000);
    then = now;
    if (skipping || !paused) {
        owed += passed * (skipping ? 24_000 : speed);
        const steps = Math.min(600, Math.floor(owed)), ended = desk.ended.length;
        owed = Math.min(owed - steps, 1);
        for (let i = 0; i < steps && desk.ended.length === ended; i++)
            desk.step();
        if (steps)
            dirty = true;
        if (desk.ended.length > ended)
            after();
        else if (desk.notes.length !== notes) {
            drawLog();
            refresh();
        }
        notes = desk.notes.length;
        if (skipping && !desk.held.qty && !desk.waiting)
            skipping = false;
    }
    if (dirty && now > refreshAt && !paused)
        refresh();
    if (dirty && size.w) {
        dirty = false;
        drawChart();
        drawLines();
    }
    requestAnimationFrame(frame);
}
drawTicket();
drawLog();
showStudy(el('strips'), el('check-say'));
document.fonts.ready.then(() => { dirty = true; });
requestAnimationFrame(frame);
// For the browser tests
Object.assign(globalThis, { stopgap: { get desk() { return desk; }, get ticket() { return ticket; }, power: POWER } });

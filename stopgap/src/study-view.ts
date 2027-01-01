// Draws the results of study.ts: one mark for each losing trade.

import { STOCKS, type StockId } from './market.ts';

interface Sum { mean: number; worst5: number }
interface Study { risk: number; stocks: Record<StockId, { stopped: number; usual: Sum; stopgap: Sum; dots: { usual: number[]; stopgap: number[] } }> }

const NS = 'http://www.w3.org/2000/svg';
function svg(tag: string, set: Record<string, string | number>, text?: string) {
  const node = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(set)) node.setAttribute(k, String(v));
  if (text !== undefined) node.textContent = text;
  return node;
}

export async function showStudy(box: HTMLElement, say: HTMLElement) {
  let study: Study;
  try { study = await (await fetch('study.json')).json(); } catch { say.textContent = "The results didn't load. Refresh the page to try again."; return; }
  const dollars = (x: number) => '$' + Math.round((x * study.risk) / 100).toLocaleString('en-US');
  const all = Object.values(study.stocks).reduce((n, s) => n + s.stopped, 0), { small } = study.stocks;
  say.textContent = `These are ${all.toLocaleString('en-US')} simulated trades that hit their stop. Each one was supposed to lose ${dollars(1)}. In the small stock, the usual size really lost ${dollars(small.usual.mean)} on average, and Stopgap's size lost ${dollars(small.stopgap.mean)}.`;

  const most = 3.2;
  for (const id of Object.keys(STOCKS) as StockId[]) {
    const s = study.stocks[id], part = document.createElement('div'), head = document.createElement('h3');
    part.className = 'strip';
    head.textContent = STOCKS[id].name;
    const table = document.createElement('table');
    table.innerHTML = '<thead><tr><th scope="col"><span class="off">Size</span></th><th scope="col">Average loss</th><th scope="col">Worst 1 in 20</th></tr></thead>';
    const rows = document.createElement('tbody');
    const art = svg('svg', { viewBox: '0 0 600 104', role: 'img', 'aria-label': `${STOCKS[id].name}: with the usual size the losses spread well past ${dollars(1)}. With Stopgap's size they stay close to it.` });
    const X = (v: number) => 8 + (Math.min(most, v) / most) * 584;
    art.append(svg('line', { x1: X(1), x2: X(1), y1: 4, y2: 84, class: 'goal' }));
    for (const v of [0, 1, 2, 3]) art.append(svg('text', { x: X(v), y: 99, 'text-anchor': v ? 'middle' : 'start' }, dollars(v)));
    ([['usual', 'Usual size', 10], ['stopgap', 'Stopgap', 50]] as const).forEach(([key, label, top]) => {
      s.dots[key].forEach((v, i) => art.append(svg('line', { x1: X(v), x2: X(v), y1: top + ((i * 7) % 11), y2: top + 19 + ((i * 7) % 11), class: key })));
      const row = rows.insertRow(), name = document.createElement('th');
      name.scope = 'row'; name.textContent = label; name.className = key;
      row.append(name);
      row.insertCell().textContent = dollars(s[key].mean);
      row.insertCell().textContent = dollars(s[key].worst5);
    });
    table.append(rows);
    part.append(head, art, table);
    box.append(part);
  }
}

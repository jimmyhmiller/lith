import {TYPES, axisLabels, histogram, number, plot, scaleOf, thin, time, timeTicks, type Chart, type Plot, type Point, type Series, type Type, type Update} from './chart';

declare const lithPanel: {command(id: string, argument?: unknown): Promise<unknown>};
declare global { interface Window { lithCanvasPaneId?: string } }

const id = window.lithCanvasPaneId ?? 'chart';
const element = <T extends HTMLElement>(name: string) => document.getElementById(name) as T;
const legend = element('legend'), typePicker = element<HTMLSelectElement>('type'), surface = element('plot'), table = element('table');
const empty = element('empty'), tip = element('tip');
const TABLE_ROWS = 500, BAR = 24, GAP = 2;

let chart: Chart | null = null, asTable = false, loading = false, again = false, scheduled = false;
/** Series switched off in the legend, by name so that new data keeps them off. */
const hidden = new Set<string>();

/** Where the pointer or the arrow keys can go, and what is there. */
interface Stop { x: number; y: number; title: string; rows: {slot: number; name: string; value: number}[]; mark: SVGElement[] }
let stops: Stop[] = [], nearest: (x: number, y: number) => number = () => -1, current = -1, overlay: SVGGElement | null = null;

const svg = <K extends keyof SVGElementTagNameMap>(name: K, attributes: Record<string, string | number> = {}, text?: string) => {
  const node = document.createElementNS('http://www.w3.org/2000/svg', name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
};
const pen = document.createElement('canvas').getContext('2d');
function widthOf(text: string): number {
  if (!pen) return text.length * 6.2;
  pen.font = `11px ${getComputedStyle(document.body).fontFamily}`;
  return pen.measureText(text).width;
}
function fit(text: string, width: number): string {
  if (widthOf(text) <= width) return text;
  let low = 0, high = text.length;
  while (low < high) { const middle = (low + high + 1) >> 1; if (widthOf(text.slice(0, middle) + '…') <= width) low = middle; else high = middle - 1; }
  return low ? text.slice(0, low) + '…' : '';
}
const at = (n: number) => n.toFixed(1);
const color = (slot: number) => `var(--s${slot})`;

function extent(values: Iterable<number>): [number, number] | null {
  let low = Infinity, high = -Infinity;
  for (const value of values) { if (value < low) low = value; if (value > high) high = value; }
  return low <= high ? [low, high] : null;
}
function* each(series: Series[], key: 'x' | 'y') { for (const one of series) for (const point of one.points) if (point.y !== null) yield point[key]!; }

interface Shown { slot: number; series: Series }

function draw(): void {
  scheduled = false;
  const data = chart && chart.columns.length ? plot(chart) : null;
  const shownData = data && data.type === 'histogram' ? histogram(data, hidden) : data;
  empty.hidden = !!data; surface.hidden = !data || asTable; table.hidden = !data || !asTable; typePicker.hidden = !data;
  stops = []; overlay = null;
  if (!data || !shownData) {
    legend.replaceChildren(); surface.replaceChildren();
    element('why').textContent = chart ? 'Waiting for data.' : 'No data yet. Pipe some in from a terminal:';
    const how = element('how');
    how.hidden = !!chart;
    how.textContent = id === 'chart' ? 'COMMAND | lith pipe lith.charts' : `COMMAND | lith pipe lith.charts --id ${id}`;
    element('status').textContent = element('notes').textContent = '';
    return;
  }
  typePicker.value = asTable ? 'table' : data.type;
  drawLegend(data);
  const notes = [...data.notes];
  if (asTable) drawTable(notes);
  else {
    const shown = shownData.series.map((series, slot) => ({slot, series})).filter(one => !hidden.has(one.series.name));
    if (!shown.some(one => one.series.points.some(point => point.y !== null))) {
      surface.replaceChildren();
      notes.push(data.series.length ? 'Nothing is switched on.' : 'There are no numbers to plot in this data.');
    } else if (shownData.type === 'bar' || shownData.type === 'histogram') drawBars(shownData, shown, notes);
    else drawPoints(shownData, shown);
  }
  const kept = chart!.rows.length, all = chart!.total.toLocaleString();
  const size = kept < chart!.total ? `Last ${kept.toLocaleString()} of ${all} rows` : `${all} ${kept === 1 ? 'row' : 'rows'}`;
  element('status').textContent = `${size} · ${chart!.done ? 'finished' : 'receiving, last at'} ${time(chart!.updated, Date.now() - chart!.updated)}`;
  element('notes').textContent = notes.join(' ');
  if (current >= 0) show(Math.min(current, stops.length - 1));
}

function drawLegend(data: Plot): void {
  legend.className = data.type === 'line' ? 'lines' : data.type === 'scatter' ? 'dots' : '';
  // One series has nothing to be told apart from; its name is the axis title.
  const wanted = data.series.length > 1 ? data.series : [];
  const same = wanted.length === legend.children.length && wanted.every((one, i) => (legend.children[i] as HTMLElement).dataset.name === one.name);
  if (!same) legend.replaceChildren(...wanted.map((one, slot) => {
    const button = document.createElement('button'), key = document.createElement('i'), name = document.createElement('span');
    key.style.background = color(slot);
    name.textContent = button.title = button.dataset.name = one.name;
    button.append(key, name);
    button.onclick = () => { if (!hidden.delete(one.name)) hidden.add(one.name); schedule(); };
    return button;
  }));
  for (const button of legend.children) button.setAttribute('aria-pressed', String(!hidden.has((button as HTMLElement).dataset.name!)));
}

function drawTable(notes: string[]): void {
  const {columns, rows} = chart!, last = rows.slice(-TABLE_ROWS), numeric = columns.map((_, i) => last.every(row => typeof (row[i] ?? 0) === 'number'));
  if (last.length < rows.length) notes.push(`The table shows the last ${TABLE_ROWS}.`);
  const line = (tag: 'th' | 'td', texts: string[]) => {
    const row = document.createElement('tr');
    row.append(...texts.map((text, i) => { const node = document.createElement(tag); node.textContent = text; if (numeric[i]) node.className = 'n'; return node; }));
    return row;
  };
  const node = document.createElement('table');
  node.append(line('th', columns), ...last.map(row => line('td', columns.map((_, i) => row[i] === null || row[i] === undefined ? '' : String(row[i])))));
  table.replaceChildren(node);
}

const size = () => ({width: Math.max(160, surface.clientWidth || 640), height: Math.max(120, surface.clientHeight || 400)});
function canvas(width: number, height: number, label: string): SVGSVGElement {
  const root = svg('svg', {width, height, viewBox: `0 0 ${width} ${height}`, tabindex: 0, role: 'img', 'aria-label': label});
  root.onpointermove = event => { const box = root.getBoundingClientRect(); show(nearest((event.clientX - box.left) * width / (box.width || width), (event.clientY - box.top) * height / (box.height || height))); };
  root.onpointerleave = root.onblur = () => show(-1);
  root.onkeydown = event => {
    const by = {ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1}[event.key];
    if (event.key === 'Escape') show(-1);
    else if (event.key === 'Home') show(0);
    else if (event.key === 'End') show(stops.length - 1);
    else if (by) show(current < 0 ? (by > 0 ? 0 : stops.length - 1) : Math.max(0, Math.min(stops.length - 1, current + by)));
    else return;
    event.preventDefault();
  };
  return root;
}
const describe = (data: Plot) => `${data.type} chart of ${data.series.map(one => one.name).join(', ')}${data.xName ? ` by ${data.xName}` : ''}`;

/** Line, area and scatter charts. */
function drawPoints(data: Plot, shown: Shown[]): void {
  const {width, height} = size(), series = shown.map(one => one.series), scatter = data.type === 'scatter';
  const [lowX, highX] = extent(each(series, 'x'))!, [lowY, highY] = extent(each(series, 'y'))!;
  // Close to zero, start there; an area always does, since its height is what it says.
  const zero = data.type === 'area' || lowY >= 0 && lowY < highY / 2;
  const ticks = scaleOf(zero ? Math.min(0, lowY) : lowY, zero ? Math.max(0, highY) : highY, Math.max(2, Math.floor(height / 55)));
  const labels = axisLabels(ticks), minY = ticks[0]!, maxY = ticks.at(-1)!;
  const left = 14 + Math.max(...labels.map(widthOf)) + 8, top = data.yName ? 26 : 10, bottom = data.xName ? 40 : 24;
  const ends = !scatter && shown.length > 1 && shown.length <= 4 ? Math.min(96, Math.max(...series.map(one => widthOf(one.name)))) + 12 : 0;
  let right = 16 + ends;
  if (width - left - right < 160) right = 16;
  const pad = scatter ? 8 : 0, innerWidth = width - left - right - 2 * pad, innerHeight = height - top - bottom;
  const spanX = highX - lowX || 1;
  const toX = (x: number) => left + pad + (highX === lowX ? innerWidth / 2 : (x - lowX) / spanX * innerWidth);
  const toY = (y: number) => top + (maxY - y) / (maxY - minY) * innerHeight;
  const root = canvas(width, height, describe(data));
  ticks.forEach((tick, i) => {
    root.append(svg('line', {class: tick === 0 ? 'base' : 'grid', x1: left, x2: width - right, y1: at(toY(tick)), y2: at(toY(tick))}),
      svg('text', {x: left - 8, y: at(toY(tick) + 4), 'text-anchor': 'end'}, labels[i]));
  });
  if (data.yName) root.append(svg('text', {class: 'name', x: 14, y: 14}, fit(data.yName, width - 28)));
  if (data.xName) root.append(svg('text', {x: left + (width - left - right) / 2, y: height - 8, 'text-anchor': 'middle'}, fit(data.xName, innerWidth)));
  const count = Math.max(1, Math.floor(innerWidth / 80));
  const marks = data.kind === 'time' ? timeTicks(lowX, highX, count)
    : data.kind === 'category' ? data.categories.map((label, i) => ({at: i, label}))
    : (() => { const all = scaleOf(lowX, highX, count).filter(x => x >= lowX && x <= highX && (data.kind !== 'index' || Number.isInteger(x))), names = axisLabels(all); return all.map((x, i) => ({at: x, label: names[i]!})); })();
  let free = left - 4;
  for (const mark of marks) {
    const label = fit(mark.label, 120), half = widthOf(label) / 2, x = Math.min(width - 4 - half, Math.max(toX(mark.at), 4 + half));
    if (x - half < free) continue;
    root.append(svg('text', {x: at(x), y: height - bottom + 17, 'text-anchor': 'middle'}, label));
    free = x + half + 12;
  }
  const points = Math.max(...series.map(one => one.points.length)), dot = points > 2000 ? 3 : points > 400 ? 5 : 8;
  for (const {slot, series: one} of shown) {
    if (scatter) {
      const path = one.points.map(point => point.y === null ? '' : `M${at(toX(point.x))} ${at(toY(point.y))}h0`).join('');
      if (dot === 8) root.append(svg('path', {class: 'ring', d: path, 'stroke-width': dot + 2 * GAP}));
      root.append(svg('path', {class: 'dots', d: path, 'stroke-width': dot, stroke: color(slot), ...(dot < 8 && {opacity: .7})}));
      continue;
    }
    const runs: Point[][] = [];
    let open = false;
    for (const point of thin(one.points, toX)) {
      if (point.y === null) { open = false; continue; }
      if (!open) runs.push([]);
      runs.at(-1)!.push(point);
      open = true;
    }
    const trace = (run: Point[]) => 'M' + run.map(point => `${at(toX(point.x))} ${at(toY(point.y!))}`).join('L') + (run.length === 1 ? 'h0' : '');
    const path = runs.map(trace).join(''), floor = at(toY(Math.max(minY, Math.min(0, maxY))));
    if (data.type === 'area')
      root.append(svg('path', {class: 'wash', fill: color(slot), d: runs.map(run => `${trace(run)}L${at(toX(run.at(-1)!.x))} ${floor}L${at(toX(run[0]!.x))} ${floor}Z`).join('')}));
    root.append(svg('path', {class: 'line', d: path, stroke: color(slot)}));
    // A value with a gap on both sides has no line to show it.
    const alone = runs.filter(run => run.length === 1).map(trace).join('');
    if (alone) root.append(svg('path', {class: 'dots', d: alone, stroke: color(slot), 'stroke-width': 6}));
  }
  if (right > 16) {
    const names = shown.flatMap(({series: one}) => { const end = one.points.filter(point => point.y !== null).at(-1); return end ? [{name: one.name, x: toX(end.x), y: toY(end.y!)}] : []; }).sort((a, b) => a.y - b.y);
    // Labels that would touch are left to the legend rather than moved off their lines.
    if (names.every((one, i) => one.x > width - right - 4 && (!i || one.y - names[i - 1]!.y >= 13)))
      for (const one of names) root.append(svg('text', {class: 'name', x: width - right + 8, y: at(one.y + 4)}, fit(one.name, ends - 10)));
  }
  overlay = svg('g');
  root.append(overlay);
  surface.replaceChildren(root);

  const title = (x: number) => data.kind === 'time' ? time(x, spanX) : data.kind === 'category' ? data.categories[x] ?? '' : data.kind === 'index' ? `Row ${x.toLocaleString()}` : `${data.xName} ${number(x)}`;
  const mark = (x: number, y: number, slot: number) => svg('circle', {cx: at(x), cy: at(y), r: 5, fill: color(slot), stroke: 'var(--lith-surface)', 'stroke-width': GAP});
  if (scatter) {
    stops = shown.flatMap(({slot, series: one}) => one.points.filter(point => point.y !== null).map(point => {
      const x = toX(point.x), y = toY(point.y!);
      return {x, y, title: title(point.x), rows: [{slot, name: one.name, value: point.y!}], get mark() { return [mark(x, y, slot)]; }};
    })).sort((a, b) => a.x - b.x);
    nearest = (x, y) => {
      let best = -1, distance = 24 * 24;
      stops.forEach((stop, i) => { const away = (stop.x - x) ** 2 + (stop.y - y) ** 2; if (away < distance) { best = i; distance = away; } });
      return best;
    };
    return;
  }
  const together = new Map<number, Stop['rows']>();
  for (const {slot, series: one} of shown) for (const point of one.points) if (point.y !== null) {
    const rows = together.get(point.x) ?? [];
    rows.push({slot, name: one.name, value: point.y});
    together.set(point.x, rows);
  }
  stops = [...together].sort(([a], [b]) => a - b).map(([x, rows]) => ({x: toX(x), y: toY(rows[0]!.value), title: title(x), rows,
    get mark() { return [svg('line', {class: 'cross', x1: at(toX(x)), x2: at(toX(x)), y1: top, y2: height - bottom}), ...rows.map(row => mark(toX(x), toY(row.value), row.slot))]; }}));
  nearest = x => {
    let low = 0, high = stops.length - 1;
    while (low < high) { const middle = (low + high) >> 1; if (stops[middle]!.x < x) low = middle + 1; else high = middle; }
    return low > 0 && x - stops[low - 1]!.x < stops[low]!.x - x ? low - 1 : low;
  };
}

/** Bars and histograms: upright where the names fit under them, and lying down where not. */
function drawBars(data: Plot, shown: Shown[], notes: string[]): void {
  let {width, height} = size();
  const keys = data.kind === 'category' ? data.categories.map((_, i) => i) : [...new Set(shown.flatMap(one => one.series.points.map(point => point.x)))].sort((a, b) => a - b);
  const span = keys.length ? keys.at(-1)! - keys[0]! : 0;
  const names = keys.map(key => data.kind === 'category' ? data.categories[key]! : data.kind === 'time' ? time(key, span) : data.kind === 'index' ? key.toLocaleString() : number(key));
  const room = Math.max(1, Math.floor((width - 80) / 3 / shown.length)), longest = Math.max(...names.map(widthOf));
  const lying = data.type === 'bar' && data.kind === 'category' && longest + 8 > (width - 80) / names.length;
  let first = 0;
  if (!lying && keys.length > room) { first = keys.length - room; notes.push(`Showing the last ${room.toLocaleString()} of ${keys.length.toLocaleString()} bars.`); }
  const place = new Map(keys.slice(first).map((key, i) => [key, i])), bands = keys.length - first;
  const [low, high] = extent(each(shown.map(one => one.series), 'y'))!;

  const thickest = data.type === 'histogram' && shown.length === 1 ? Infinity : BAR;
  const left = lying ? 14 + Math.min(longest, width * .4) + 10 : 0, top = !lying && data.yName ? 26 : 10;
  const bottom = lying ? (data.yName ? 40 : 26) : data.xName ? 40 : 24;
  if (lying) height = Math.max(height, top + bottom + bands * (shown.length * 14 + 10));
  const ticks = scaleOf(Math.min(0, low), Math.max(0, high), Math.max(2, Math.floor(lying ? (width - left) / 90 : height / 55)));
  const labels = axisLabels(ticks), from = ticks[0]!, to = ticks.at(-1)!;
  const start = lying ? left : 14 + Math.max(...labels.map(widthOf)) + 8, right = lying ? 14 + widthOf(labels.at(-1)!) / 2 : 16;
  const along = lying ? width - start - right : height - top - bottom, across = lying ? height - top - bottom : width - start - right;
  const value = (y: number) => lying ? start + (y - from) / (to - from) * along : top + (to - y) / (to - from) * along;
  const band = across / bands, thick = Math.max(1, Math.min(thickest, (band - Math.min(band * .3, thickest === Infinity ? GAP : 12)) / shown.length - GAP * (shown.length > 1 ? 1 : 0)));
  const edge = lying ? top : start, group = thick * shown.length + GAP * (shown.length - 1);
  const root = canvas(width, height, describe(data));
  ticks.forEach((tick, i) => {
    const v = at(value(tick)), kind = tick === 0 ? 'base' : 'grid';
    if (lying) root.append(svg('line', {class: kind, x1: v, x2: v, y1: top, y2: height - bottom}), svg('text', {x: v, y: height - bottom + 16, 'text-anchor': 'middle'}, labels[i]));
    else root.append(svg('line', {class: kind, x1: start, x2: width - right, y1: v, y2: v}), svg('text', {x: start - 8, y: at(value(tick) + 4), 'text-anchor': 'end'}, labels[i]));
  });
  if (data.yName) root.append(lying ? svg('text', {x: start + along / 2, y: height - 8, 'text-anchor': 'middle'}, fit(data.yName, along)) : svg('text', {class: 'name', x: 14, y: 14}, fit(data.yName, width - 28)));
  if (data.xName && !lying) root.append(svg('text', {x: start + across / 2, y: height - 8, 'text-anchor': 'middle'}, fit(data.xName, across)));
  let free = -Infinity;
  for (let i = 0; i < bands; i++) {
    const middle = edge + (i + .5) * band, name = names[first + i]!;
    if (lying) { if (middle - 6 >= free) { root.append(svg('text', {class: 'name', x: start - 8, y: at(middle + 4), 'text-anchor': 'end'}, fit(name, start - 22))); free = middle + 6; } continue; }
    const half = widthOf(name) / 2;
    if (middle - half < Math.max(free, 2) || middle + half > width - 2) continue;
    root.append(svg('text', {x: at(middle), y: height - bottom + 17, 'text-anchor': 'middle'}, name));
    free = middle + half + 10;
  }
  const zero = value(0), rows: Stop['rows'][] = Array.from({length: bands}, () => []);
  shown.forEach(({slot, series: one}, position) => {
    let path = '';
    for (const point of one.points) {
      const i = place.get(point.x);
      if (point.y === null || i === undefined) continue;
      rows[i]!.push({slot, name: one.name, value: point.y});
      const side = edge + (i + .5) * band - group / 2 + position * (thick + GAP), tipAt = value(point.y), length = Math.abs(tipAt - zero);
      if (!length) continue;
      // Rounded at the value and square at zero.
      const round = Math.min(4, thick / 2, length), back = tipAt > zero ? -round : round, a = side, b = side + thick;
      path += lying
        ? `M${at(zero)} ${at(a)}H${at(tipAt + back)}Q${at(tipAt)} ${at(a)} ${at(tipAt)} ${at(a + round)}V${at(b - round)}Q${at(tipAt)} ${at(b)} ${at(tipAt + back)} ${at(b)}H${at(zero)}Z`
        : `M${at(a)} ${at(zero)}V${at(tipAt + back)}Q${at(a)} ${at(tipAt)} ${at(a + round)} ${at(tipAt)}H${at(b - round)}Q${at(b)} ${at(tipAt)} ${at(b)} ${at(tipAt + back)}V${at(zero)}Z`;
    }
    root.append(svg('path', {class: 'bars', d: path, fill: color(slot)}));
  });
  // With few bars and one series, each can carry its own value.
  if (shown.length === 1 && bands <= 12 && low >= 0 && (lying || band > 44)) rows.forEach((row, i) => {
    if (!row[0]) return;
    const text = number(row[0].value), end = value(row[0].value), middle = edge + (i + .5) * band;
    if (!lying && widthOf(text) < band && end > top + 12) root.append(svg('text', {class: 'name', x: at(middle), y: at(end - 5), 'text-anchor': 'middle'}, text));
    if (lying && end + 6 + widthOf(text) < width - 4) root.append(svg('text', {class: 'name', x: at(end + 6), y: at(middle + 4)}, text));
  });
  overlay = svg('g');
  root.append(overlay);
  surface.replaceChildren(root);
  stops = rows.map((row, i) => {
    const box = edge + i * band;
    return {x: lying ? start + along / 2 : box + band / 2, y: lying ? box + band / 2 : top, title: data.kind === 'number' ? `${data.xName} ${names[first + i]}` : data.kind === 'index' ? `Row ${names[first + i]}` : names[first + i]!, rows: row,
      get mark() { return [svg('rect', {class: 'band', ...(lying ? {x: start, y: at(box), width: along, height: at(band)} : {x: at(box), y: top, width: at(band), height: along})})]; }};
  });
  nearest = (x, y) => { const i = Math.floor(((lying ? y : x) - edge) / band); return i >= 0 && i < bands ? i : -1; };
}

function show(index: number): void {
  current = index;
  const stop = stops[index];
  tip.hidden = !stop || !stop.rows.length;
  overlay?.replaceChildren(...(stop?.mark ?? []));
  if (tip.hidden || !stop) return;
  const title = document.createElement('div');
  title.className = 'at';
  title.textContent = stop.title;
  tip.replaceChildren(title, ...stop.rows.map(row => {
    const line = document.createElement('div'), key = document.createElement('i'), value = document.createElement('b'), name = document.createElement('span');
    key.style.background = color(row.slot);
    value.textContent = number(row.value);
    name.textContent = row.name;
    line.append(key, value, name);
    return line;
  }));
  const box = surface.querySelector('svg')!.getBoundingClientRect(), x = box.left + stop.x, y = box.top + stop.y;
  const {offsetWidth: w, offsetHeight: h} = tip;
  tip.style.left = `${Math.max(4, x + 14 + w > innerWidth ? x - 14 - w : x + 14)}px`;
  tip.style.top = `${Math.max(4, Math.min(innerHeight - h - 4, y - h / 2))}px`;
}

function schedule(): void { if (!scheduled) { scheduled = true; requestAnimationFrame(draw); } }

async function load(): Promise<void> {
  if (loading) { again = true; return; }
  loading = true;
  try {
    do { again = false; chart = await lithPanel.command('charts.load', {id}) as Chart | null; } while (again);
    schedule();
  } catch (error) { element('notes').textContent = `Could not load this chart: ${error instanceof Error ? error.message : error}`; }
  finally { loading = false; }
}

addEventListener('lith-panel-update', event => {
  const update = (event as CustomEvent<Update>).detail;
  if (loading || !chart || update.reset || update.revision !== chart.revision + 1) { void load(); return; }
  for (const row of update.rows) chart.rows.push(row);
  if (chart.rows.length > update.kept) chart.rows = chart.rows.slice(-update.kept);
  Object.assign(chart, {revision: update.revision, columns: update.columns, total: update.total, updated: update.updated, done: update.done});
  schedule();
});
addEventListener('lith-theme', event => {
  document.documentElement.dataset.appearance = (event as CustomEvent<{appearance: string}>).detail.appearance;
  schedule();
});
typePicker.append(...[...TYPES, 'table'].map(type => { const option = document.createElement('option'); option.value = type; option.textContent = type[0]!.toUpperCase() + type.slice(1); return option; }));
typePicker.onchange = () => {
  asTable = typePicker.value === 'table';
  if (!asTable && chart) {
    chart.type = typePicker.value as Type;
    lithPanel.command('charts.type', {id, type: chart.type}).catch(error => { element('notes').textContent = `Could not save the chart type: ${error.message}`; });
  }
  show(-1);
  schedule();
};
// The plot gives way to the legend and the footer, whose text is only known once drawn.
new ResizeObserver(schedule).observe(surface);
void load();

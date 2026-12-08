import {timeOf, type Cell} from './parse';

export const TYPES = ['line', 'area', 'bar', 'scatter', 'histogram'] as const;
export type Type = typeof TYPES[number];

/** What a chart's pane needs to draw it. */
export interface Chart {
  id: string;
  title: string;
  /** Null picks one to suit the data. */
  type: Type | null;
  /** Column names. An x of "none" numbers the rows instead. */
  x: string | null; y: string[]; by: string | null;
  columns: string[];
  /** The last rows received. Short rows have nothing in their later columns. */
  rows: Cell[][];
  /** How many rows were received in all. */
  total: number;
  /** JSON objects list their fields in no meaningful order, unlike the columns of a table. */
  ordered: boolean;
  updated: number;
  done: boolean;
  revision: number;
}
/** What changed since the revision before. */
export interface Update {
  revision: number; columns: string[]; rows: Cell[][]; kept: number;
  total: number; updated: number; done: boolean;
  /** The chart started over: read all of it again. */
  reset: boolean;
}

export type Kind = 'index' | 'number' | 'time' | 'category';
export interface Point { x: number; y: number | null }
export interface Series { name: string; points: Point[] }
export interface Plot { type: Type; kind: Kind; xName: string; yName: string; series: Series[]; categories: string[]; notes: string[] }

/** The palette has eight colors that stay apart, and no ninth is made up. */
export const SERIES_LIMIT = 8;
const X_NAME = /^(x|t|ts|time|timestamp|date|datetime|step|epoch|iter|iteration|index|i|n|size|year|month|day)$/i;
const TIME_NAME = /^(t|ts|time|timestamp|date|datetime|.*(_at|_time|_ts|Time|At))$/;

const some = (chart: Chart, column: number, test: (value: Cell) => boolean) => chart.rows.some(row => test(row[column] ?? null));
const isText = (value: Cell) => typeof value === 'string';

/** Seconds or milliseconds since 1970, which only a column's name tells from a count. */
function epochScale(name: string, values: Cell[]): number {
  if (!TIME_NAME.test(name)) return 0;
  const numbers = values.filter(value => value !== null);
  if (!numbers.length) return 0;
  if (numbers.every(value => typeof value === 'number' && value > 1e9 && value < 5e9)) return 1000;
  return numbers.every(value => typeof value === 'number' && value > 1e12 && value < 5e12) ? 1 : 0;
}

/** Which columns play which part: the ones asked for, or the ones that look right. */
export function roles(chart: Chart): {x: number; y: number[]; by: number; notes: string[]} {
  const notes: string[] = [], {columns} = chart;
  const find = (name: string) => {
    const at = columns.indexOf(name);
    if (at < 0) notes.push(`There is no column “${name}”. The columns are ${columns.join(', ')}.`);
    return at;
  };
  const text = columns.map((_, i) => some(chart, i, isText));
  let by = chart.by === null ? -1 : find(chart.by), x = -1;
  const free = columns.map((_, i) => i).filter(i => i !== by && !chart.y.includes(columns[i]!));
  if (chart.x !== null) x = chart.x === 'none' ? -1 : find(chart.x);
  else if (columns.length > (by < 0 ? 1 : 2) || free.some(i => text[i]))
    x = free.find(i => text[i]) ?? (chart.ordered || chart.type === 'scatter' ? free[0] : free.find(i => X_NAME.test(columns[i]!))) ?? -1;
  // "time,host,value" repeats each time for every host: the text left over tells them apart.
  if (by < 0 && x >= 0) {
    const label = free.find(i => i !== x && text[i]);
    if (label !== undefined && new Set(chart.rows.map(row => row[x] ?? null)).size < chart.rows.length) by = label;
  }
  const y = chart.y.length ? chart.y.map(find).filter(i => i >= 0)
    : columns.map((_, i) => i).filter(i => i !== x && i !== by && some(chart, i, value => typeof value === 'number'));
  return {x, y, by, notes};
}

export function plot(chart: Chart): Plot {
  const {x, y, by, notes} = roles(chart);
  const values = chart.rows.map(row => row[x] ?? null), first = chart.total - chart.rows.length + 1;
  const scale = x < 0 ? 0 : epochScale(chart.columns[x]!, values);
  let kind: Kind = x < 0 ? 'index' : 'number';
  if (scale) kind = 'time';
  else if (values.some(isText)) kind = values.every(value => value === null || isText(value) && timeOf(value as string) !== null) ? 'time' : 'category';
  const type = chart.type ?? (kind === 'category' ? 'bar' : 'line');
  const xName = x < 0 ? '' : chart.columns[x]!;
  const categories: string[] = [], place = new Map<string, number>();
  const series = new Map<string, Series>();
  chart.rows.forEach((row, i) => {
    const value = values[i]!;
    let at: number | null;
    if (kind === 'index') at = first + i;
    else if (kind === 'number') at = value as number | null;
    else if (kind === 'time') at = value === null ? null : scale ? (value as number) * scale : timeOf(value as string);
    else {
      // Rows are separate bars unless a grouping says several belong together.
      const name = value === null ? '—' : String(value), known = by < 0 ? undefined : place.get(name);
      at = known ?? categories.push(name) - 1;
      place.set(name, at);
    }
    if (at === null && type !== 'histogram') return;
    for (const column of y) {
      const group = by < 0 ? '' : String(row[by] ?? '—');
      const name = by < 0 ? chart.columns[column]! : y.length > 1 ? `${group} · ${chart.columns[column]}` : group;
      let entry = series.get(name);
      if (!entry) series.set(name, entry = {name, points: []});
      const number = row[column] ?? null;
      entry.points.push({x: at ?? 0, y: typeof number === 'number' ? number : null});
    }
  });
  let all = [...series.values()];
  if (all.length > SERIES_LIMIT) {
    notes.push(`Showing the first ${SERIES_LIMIT} of ${all.length} series. Choose others with --y.`);
    all = all.slice(0, SERIES_LIMIT);
  }
  if (kind !== 'category' && type !== 'scatter' && type !== 'histogram') for (const one of all) one.points.sort((a, b) => a.x - b.x);
  return {type, kind, xName, yName: y.length === 1 ? chart.columns[y[0]!]! : '', series: all, categories, notes};
}

const NICE = [1, 2, 2.5, 5, 10];
export function step(span: number, count: number): number {
  const raw = span / Math.max(1, count), power = 10 ** Math.floor(Math.log10(raw));
  return NICE.find(n => n * power >= raw * 0.999999)! * power;
}
/** Round numbers from at or below MIN to at or above MAX. */
export function scaleOf(min: number, max: number, count: number): number[] {
  if (min === max) { const pad = Math.abs(min) / 10 || 1; min -= pad; max += pad; }
  const by = step(max - min, count), from = Math.floor(min / by + 1e-9), to = Math.ceil(max / by - 1e-9);
  return Array.from({length: to - from + 1}, (_, i) => Number(((from + i) * by).toPrecision(12)));
}

const SECOND = 1000, MINUTE = 60 * SECOND, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
const TIME_STEPS = [1, 2, 5, 10, 20, 50, 100, 200, 500, SECOND, 2 * SECOND, 5 * SECOND, 10 * SECOND, 15 * SECOND, 30 * SECOND,
  MINUTE, 2 * MINUTE, 5 * MINUTE, 10 * MINUTE, 15 * MINUTE, 30 * MINUTE, HOUR, 2 * HOUR, 3 * HOUR, 6 * HOUR, 12 * HOUR];
/** Local times between MIN and MAX at a natural spacing, with labels that fit it. */
export function timeTicks(min: number, max: number, count: number): {at: number; label: string}[] {
  const raw = (max - min) / Math.max(1, count), by = TIME_STEPS.find(n => n >= raw), out: {at: number; label: string}[] = [];
  const label = (at: number, options: Intl.DateTimeFormatOptions) => out.push({at, label: new Date(at).toLocaleString(undefined, options)});
  if (by) {
    const zone = new Date(min).getTimezoneOffset() * MINUTE;
    for (let at = Math.ceil((min - zone) / by) * by + zone; at <= max; at += by) {
      const date = new Date(at);
      if (by >= MINUTE && !date.getHours() && !date.getMinutes()) label(at, {month: 'short', day: 'numeric'});
      else label(at, {hour: 'numeric', minute: '2-digit', ...(by < MINUTE && {second: '2-digit'}), ...(by < SECOND && {fractionalSecondDigits: 3}), hourCycle: 'h23'});
    }
    return out;
  }
  const days = raw / DAY, start = new Date(min);
  if (days <= 14) {
    const every = [1, 2, 7, 14].find(n => n >= days)!;
    for (const date = new Date(start.getFullYear(), start.getMonth(), start.getDate()); date.getTime() <= max; date.setDate(date.getDate() + every))
      if (date.getTime() >= min) label(date.getTime(), {month: 'short', day: 'numeric'});
  } else {
    const months = [1, 3, 6, 12].find(n => n >= days / 31) ?? 12 * Math.ceil(step(days / 31 / 12, 1));
    const date = new Date(start.getFullYear(), months >= 12 ? 0 : Math.floor(start.getMonth() / months) * months, 1);
    for (; date.getTime() <= max; date.setMonth(date.getMonth() + months))
      if (date.getTime() >= min) label(date.getTime(), months >= 12 || !date.getMonth() ? {year: 'numeric'} : {month: 'short'});
  }
  return out;
}

/** Labels for an axis: in full below 10,000, and shortened all along one that gets there. */
export function axisLabels(ticks: number[]): string[] {
  const compact = ticks.some(tick => Math.abs(tick) >= 10000);
  const format = new Intl.NumberFormat(undefined, compact ? {notation: 'compact', maximumFractionDigits: 2} : {maximumFractionDigits: 10});
  return ticks.map(tick => tick && Math.abs(tick) < 1e-6 ? tick.toExponential() : format.format(tick));
}
export function number(value: number): string {
  const size = Math.abs(value);
  if (size && size < 1e-6) return value.toExponential(3);
  return value.toLocaleString(undefined, size >= 1 ? {maximumFractionDigits: size >= 1000 ? 2 : 4} : {maximumSignificantDigits: 4});
}
export const time = (at: number, span: number) => new Date(at).toLocaleString(undefined, {
  ...(span > DAY / 2 && {month: 'short', day: 'numeric'}), ...(span > 300 * DAY && {year: 'numeric'}),
  ...(span < 60 * DAY && {hour: 'numeric', minute: '2-digit', second: '2-digit', hourCycle: 'h23' as const})});

/** The lowest and highest of the points in each pixel column, in order, so that a long
 * line keeps its spikes. Gaps stay gaps. */
export function thin(points: Point[], toX: (x: number) => number): Point[] {
  const out: Point[] = [];
  let i = 0;
  while (i < points.length) {
    const point = points[i]!;
    if (point.y === null) { if (out.at(-1)?.y !== null) out.push(point); i++; continue; }
    const column = Math.floor(toX(point.x));
    let low = i, high = i, last = i;
    while (last + 1 < points.length && points[last + 1]!.y !== null && Math.floor(toX(points[last + 1]!.x)) === column) {
      last++;
      if (points[last]!.y! < points[low]!.y!) low = last;
      if (points[last]!.y! > points[high]!.y!) high = last;
    }
    for (const at of [...new Set([i, low, high, last])].sort((a, b) => a - b)) out.push(points[at]!);
    i = last + 1;
  }
  return out;
}

/** Counts of each series' values in shared, round-numbered bins. */
export function histogram(data: Plot, hidden: Set<string>): Plot {
  const seen = data.series.filter(one => !hidden.has(one.name)).flatMap(one => one.points.flatMap(point => point.y === null ? [] : [point.y]));
  let low = Infinity, high = -Infinity;
  for (const value of seen) { if (value < low) low = value; if (value > high) high = value; }
  if (!seen.length) return {...data, kind: 'category', categories: []};
  const edges = scaleOf(low, high, Math.min(30, Math.max(5, Math.ceil(Math.sqrt(seen.length))))), by = edges[1]! - edges[0]!;
  const labels = axisLabels(edges), bins = edges.length - 1;
  return {...data, kind: 'category', xName: data.yName, yName: 'Count', categories: Array.from({length: bins}, (_, i) => `${labels[i]} – ${labels[i + 1]}`),
    series: data.series.map(one => {
      const counts = new Array<number>(bins).fill(0);
      for (const {y} of one.points) if (y !== null && y >= edges[0]! && y <= edges[bins]!) counts[Math.min(bins - 1, Math.floor((y - edges[0]!) / by + 1e-9))]!++;
      return {name: one.name, points: counts.map((y, x) => ({x, y}))};
    })};
}

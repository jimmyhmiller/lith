import {lith, type Json, type PipeInput} from '../../sdk/src/index';
import {TYPES, type Chart, type Type, type Update} from './chart';
import {FORMATS, feed, parser, type Cell, type Format, type ParserState} from './parse';

/** Charts of piped data. Each chart is a pane, and is saved with its data in extension
 * storage after every piece, so a reload in the middle of a stream loses nothing. */
const USAGE = `Usage: COMMAND | lith pipe lith.charts [OPTIONS]
Reads CSV, TSV, columns separated by spaces, or JSON, and draws it as it arrives.
  --title TEXT        the pane's title; the same title replaces the same chart
  --id NAME           name the chart something other than its title
  --type TYPE         ${TYPES.join(', ')}
  --x COLUMN          the horizontal axis, or "none" to number the rows
  --y COLUMN[,...]    what to plot; otherwise every column of numbers
  --by COLUMN         one series for each value of this column
  --last N            keep the last N rows (10000)
  --append            add to the chart's data instead of replacing it
  --format FORMAT     ${FORMATS.join(', ')}; otherwise worked out from the input
  --header yes|no     whether the first line names the columns
  --reveal            go to the chart`;

const ROW_LIMIT = 10000, NUMBER_LIMIT = 30000, CHART_LIMIT = 400000, STORAGE_LIMIT = 900000;

interface Options {
  id: string; title: string; type: Type | null; x: string | null; y: string[]; by: string | null;
  last: number; append: boolean; reveal: boolean; format: Format | null; header: boolean | null;
}
interface Stored {
  chart: Chart;
  stream: string;
  /** The next piece expected. An earlier one is a repeat. */
  next: number;
  parser: ParserState;
  /** This stream has sent no rows yet: CHART is what it will replace, or is empty. */
  waiting: boolean;
}

const oneOf = <T extends string>(name: string, value: string, all: readonly T[]): T => {
  if (!(all as readonly string[]).includes(value)) throw Error(`--${name} must be one of ${all.join(', ')}, not ${value}`);
  return value as T;
};

function options(args: string[]): Options {
  const out: Options = {id: '', title: '', type: null, x: null, y: [], by: null, last: ROW_LIMIT, append: false, reveal: false, format: null, header: null};
  for (let i = 0; i < args.length; i++) {
    const [, name, inline] = /^--([a-z]+)(?:=([^]*))?$/.exec(args[i]!) ?? [];
    if (name === 'help') throw Error(USAGE);
    if (name === 'append' || name === 'reveal') { out[name] = true; continue; }
    if (!name || !['title', 'id', 'type', 'x', 'y', 'by', 'last', 'format', 'header'].includes(name)) throw Error(`Unknown option ${args[i]}\n${USAGE}`);
    const value = inline ?? args[++i];
    if (value === undefined) throw Error(`--${name} needs a value`);
    if (name === 'type') out.type = oneOf(name, value, TYPES);
    else if (name === 'format') out.format = oneOf(name, value, FORMATS);
    else if (name === 'header') out.header = oneOf(name, value, ['yes', 'no']) === 'yes';
    else if (name === 'y') out.y = value.split(',').map(column => column.trim()).filter(Boolean);
    else if (name === 'last') {
      out.last = Number(value);
      if (!Number.isSafeInteger(out.last) || out.last < 1) throw Error(`--last must be a whole number above 0, not ${value}`);
    } else out[name as 'title' | 'id' | 'x' | 'by'] = value;
  }
  const slug = (out.id || out.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  if ((out.id || out.title) && !slug) throw Error('Give the chart an --id with a letter or digit in it');
  out.id = slug || 'chart';
  out.title ||= 'Chart';
  return out;
}

const keyOf = (id: string) => `chart/${lith.workspace.current().id}/${id}`;
const read = (key: string) => lith.storage.get<Json>(key, null) as unknown as Stored | null;

/** Save STORED, dropping the data of the charts updated longest ago if there is no room. */
function write(key: string, stored: Stored): void {
  const size = JSON.stringify(stored).length;
  const others = lith.storage.get<{key: string; size: number}[]>('charts', []).filter(entry => entry.key !== key);
  let total = others.reduce((sum, entry) => sum + entry.size, size);
  while (total > STORAGE_LIMIT && others.length) {
    const oldest = others.shift()!;
    lith.storage.set(oldest.key, null);
    total -= oldest.size;
  }
  lith.storage.set(key, stored as unknown as Json);
  lith.storage.set('charts', [...others, {key, size}]);
}

const blank = (from: Options): Chart => ({id: from.id, title: from.title, type: from.type, x: from.x, y: from.y, by: from.by,
  columns: [], rows: [], total: 0, ordered: true, updated: Date.now(), done: false, revision: 0});

/** Keep only as many of the last rows as there is room for. */
function trim(chart: Chart, last: number): void {
  const keep = Math.min(last, Math.floor(NUMBER_LIMIT / Math.max(1, chart.columns.length)));
  if (chart.rows.length > keep) chart.rows = chart.rows.slice(-keep);
  for (let size = JSON.stringify(chart.rows).length; size > CHART_LIMIT; size = JSON.stringify(chart.rows).length)
    chart.rows = chart.rows.slice(Math.ceil(chart.rows.length * (1 - CHART_LIMIT / size)) + 1);
}

function start(input: PipeInput, wanted: Options): Stored {
  const key = keyOf(wanted.id), before = read(key);
  const chart = before?.chart ?? blank(wanted);
  const stored: Stored = {chart, stream: input.stream, next: 1, waiting: true,
    parser: parser(wanted.format, wanted.header, wanted.append ? [...chart.columns] : [])};
  write(key, stored);
  lith.panels.html({id: wanted.id, title: wanted.title, path: 'chart.html', flow: true, background: !wanted.reveal});
  return stored;
}

function receive(input: PipeInput, wanted: Options): Stored {
  const key = keyOf(wanted.id), stored = read(key);
  if (!stored) throw Error(`The data of chart ${wanted.id} is gone. Run the command again.`);
  if (stored.stream !== input.stream) throw Error(`Another command is now sending to chart ${wanted.id}. Use --id to keep them apart.`);
  if (input.sequence < stored.next) return stored;
  if (input.sequence > stored.next) throw Error('Some of the data was lost. Run the command again.');
  const rows: Cell[][] = feed(stored.parser, input.text, input.end);
  stored.next++;
  let chart = stored.chart, reset = false;
  if (stored.waiting && rows.length) {
    // The first rows, not the start of the command, are what replace the old chart.
    const old = chart;
    if (!wanted.append || !old.rows.length) chart = blank(wanted);
    chart.title = wanted.title;
    chart.type = wanted.type ?? old.type;
    if (wanted.append) { chart.x = wanted.x ?? old.x; chart.y = wanted.y.length ? wanted.y : old.y; chart.by = wanted.by ?? old.by; }
    chart.ordered = stored.parser.format !== 'json';
    chart.revision = old.revision;
    stored.chart = chart;
    stored.waiting = false;
    reset = true;
  }
  if (input.end && stored.waiting) throw Error('The input had no rows in it');
  if (rows.length || input.end) {
    chart.columns = stored.parser.columns;
    for (const row of rows) chart.rows.push(row);
    chart.total += rows.length;
    chart.updated = Date.now();
    chart.done = input.end;
    chart.revision++;
    trim(chart, wanted.last);
    const update: Update = {revision: chart.revision, columns: chart.columns, rows: reset ? [] : rows.slice(-chart.rows.length), kept: chart.rows.length,
      total: chart.total, updated: chart.updated, done: chart.done, reset};
    lith.panels.update(wanted.id, update as unknown as Json);
  }
  write(key, stored);
  return stored;
}

lith.commands.register({id: 'charts.pipe', title: 'Charts: Piped data', palette: false, run(argument): Json {
  const input = argument as unknown as PipeInput;
  const wanted = options(input.args);
  const {chart} = input.sequence === 0 ? start(input, wanted) : receive(input, wanted);
  return {chart: wanted.id, rows: chart.total};
}});

lith.commands.register({id: 'charts.open', title: 'Charts: New chart', run() {
  lith.panels.html({id: 'chart', title: 'Chart', path: 'chart.html', reveal: true});
}});

const named = (argument: Json | undefined) => {
  const id = (argument as {id?: unknown} | null)?.id;
  if (typeof id !== 'string') throw Error('Expected a chart id');
  return keyOf(id);
};
lith.commands.register({id: 'charts.load', title: 'Charts: Load', palette: false,
  run: argument => (read(named(argument))?.chart ?? null) as unknown as Json});

lith.commands.register({id: 'charts.type', title: 'Charts: Choose type', palette: false, run(argument) {
  const key = named(argument), stored = read(key);
  if (!stored) throw Error('This chart has no data');
  stored.chart.type = oneOf('type', String((argument as {type?: unknown}).type), TYPES);
  write(key, stored);
}});

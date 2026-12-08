/** Rows from text that arrives in pieces. All of a parser's state is plain JSON, so it
 * can be saved between pieces. */
export type Cell = number | string | null;
export const FORMATS = ['csv', 'tsv', 'words', 'json'] as const;
export type Format = typeof FORMATS[number];

export interface ParserState {
  format: Format | null;
  /** Whether the first line names the columns. Null works it out from that line. */
  header: boolean | null;
  started: boolean;
  columns: string[];
  /** Text of a row that is not finished. */
  carry: string;
  /** Inside a JSON array whose elements are the rows. */
  unwrapped: boolean;
  /** A first JSON array of plain values: one row, or the whole of a single series. */
  held: Cell[] | null;
}

const CELL_LIMIT = 200, COLUMN_LIMIT = 64, CARRY_LIMIT = 262144;

export const parser = (format: Format | null = null, header: boolean | null = null, columns: string[] = []): ParserState =>
  ({format, header, started: false, columns, carry: '', unwrapped: false, held: null});

const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?%?$/i;
const MISSING = /^(nan|null|none|n\/?a|[+-]?inf(inity)?|-)?$/i;
const DATE = /^(\d{4})[-/](\d\d)(?:[-/](\d\d))?(?:[T ](\d\d):(\d\d)(?::(\d\d(?:\.\d+)?))?)?\s?(Z|[+-]\d\d:?\d\d)?$/;
const CLOCK = /^(\d\d?):(\d\d)(?::(\d\d(?:\.\d+)?))?$/;

/** The instant TEXT names, in local time unless it gives a zone. A time alone is today's. */
export function timeOf(text: string): number | null {
  const date = DATE.exec(text);
  if (date) {
    const [, year, month, day = '1', hour = '0', minute = '0', second = '0', zone] = date;
    const parts = [+year!, +month! - 1, +day, +hour, +minute, Math.floor(+second), Math.round((+second % 1) * 1000)] as const;
    if (!zone) return new Date(...parts).getTime();
    const sign = zone[0] === '-' ? -1 : 1, digits = zone.replace(/\D/g, '');
    const offset = zone === 'Z' ? 0 : sign * (+digits.slice(0, 2) * 60 + +digits.slice(2)) * 60000;
    return Date.UTC(...parts) - offset;
  }
  const clock = CLOCK.exec(text);
  if (!clock) return null;
  const day = new Date();
  return new Date(day.getFullYear(), day.getMonth(), day.getDate(), +clock[1]!, +clock[2]!).getTime() + Number(clock[3] ?? 0) * 1000;
}

export function cell(text: string): Cell {
  const trimmed = text.trim();
  if (MISSING.test(trimmed)) return null;
  if (NUMBER.test(trimmed)) return Number(trimmed.replace('%', ''));
  return trimmed.slice(0, CELL_LIMIT);
}

/** Complete delimited records in TEXT, and where the unfinished one starts. */
function records(text: string, delimiter: string, end: boolean): {rows: string[][]; rest: number} {
  const rows: string[][] = [];
  let row: string[] = [], field = '', quoted = false, wasQuoted = false, rest = 0;
  const finish = (next: number) => {
    row.push(field);
    if (row.length > 1 || wasQuoted || row[0]!.trim()) rows.push(row);
    row = []; field = ''; wasQuoted = false; rest = next;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      // The character after a quote decides what it means, and may not be here yet.
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else if (i + 1 < text.length || end) quoted = false;
    } else if (c === '"' && !field.trim()) { field = ''; quoted = wasQuoted = true; }
    else if (c === delimiter) { row.push(field); field = ''; }
    else if (c === '\n') finish(i + 1);
    else if (c !== '\r') field += c;
  }
  if (end && quoted) throw Error('A quoted value in the input has no closing quote');
  if (end && (field || row.length)) finish(text.length);
  return {rows, rest};
}

function words(text: string, end: boolean): {rows: string[][]; rest: number} {
  const rest = end ? text.length : text.lastIndexOf('\n') + 1;
  return {rows: text.slice(0, rest).split('\n').map(line => line.trim()).filter(Boolean).map(line => line.split(/\s+/)), rest};
}

const unnamed = (n: number) => n === 1 ? ['value'] : Array.from({length: n}, (_, i) => `column ${i + 1}`);

function columnOf(state: ParserState, name: string): number {
  const at = state.columns.indexOf(name);
  if (at >= 0) return at;
  if (state.columns.length >= COLUMN_LIMIT) throw Error(`The input has more than ${COLUMN_LIMIT} columns`);
  return state.columns.push(name) - 1;
}

function delimited(state: ParserState, end: boolean): Cell[][] {
  const format = state.format!;
  const {rows, rest} = format === 'words' ? words(state.carry, end) : records(state.carry, format === 'tsv' ? '\t' : ',', end);
  state.carry = state.carry.slice(rest);
  const out: Cell[][] = [];
  for (let row of rows) {
    // "2026-12-03 16:00 5" is a time and a number, not three columns.
    if (format === 'words' && row.length > 2 && /^\d{4}-\d\d-\d\d$/.test(row[0]!) && CLOCK.test(row[1]!))
      row = [`${row[0]} ${row[1]}`, ...row.slice(2)];
    if (!state.started) {
      state.started = true;
      const header = state.header ?? row.every(text => typeof cell(text) !== 'number' && timeOf(text.trim()) === null);
      if (header) {
        const names = row.map((text, i) => text.trim().slice(0, CELL_LIMIT) || `column ${i + 1}`);
        if (names.length > COLUMN_LIMIT) throw Error(`The input has more than ${COLUMN_LIMIT} columns`);
        if (!state.columns.length) state.columns = names.map((name, i) => names.indexOf(name) === i ? name : `${name} (${i + 1})`);
        else if (names.join('\n') !== state.columns.join('\n'))
          throw Error(`The columns are ${names.join(', ')}, but the chart has ${state.columns.join(', ')}`);
        continue;
      }
    }
    if (!state.columns.length) state.columns = unnamed(row.length);
    while (state.columns.length < row.length) columnOf(state, `column ${state.columns.length + 1}`);
    out.push(row.map(cell));
  }
  return out;
}

type Value = null | boolean | number | string | Value[] | {[key: string]: Value};
const plain = (value: Value): value is null | boolean | number | string => value === null || typeof value !== 'object';
const scalar = (value: null | boolean | number | string): Cell =>
  typeof value === 'boolean' ? Number(value) : typeof value === 'string' ? cell(value) : value;

function fromObject(state: ParserState, object: {[key: string]: Value}): Cell[] {
  const row: Cell[] = [];
  const visit = (value: {[key: string]: Value}, prefix: string) => {
    for (const [key, inner] of Object.entries(value)) {
      if (plain(inner)) row[columnOf(state, prefix + key)] = scalar(inner);
      else if (!Array.isArray(inner)) visit(inner, `${prefix}${key}.`);
    }
  };
  visit(object, '');
  return Array.from(row, value => value ?? null);
}

function fromValues(state: ParserState, values: Cell[]): Cell[] {
  if (!state.columns.length) state.columns = unnamed(values.length);
  while (state.columns.length < values.length) columnOf(state, `column ${state.columns.length + 1}`);
  return values;
}

function fromJson(state: ParserState, value: Value): Cell[][] {
  if (plain(value)) return [fromValues(state, [scalar(value)])];
  if (!Array.isArray(value)) {
    // {"time": [...], "value": [...]} holds columns rather than a row.
    const columns = Object.entries(value);
    if (columns.length && columns.every(([, inner]) => Array.isArray(inner) && inner.every(plain))) {
      const length = Math.max(...columns.map(([, inner]) => (inner as Value[]).length));
      return Array.from({length}, (_, i) =>
        fromObject(state, Object.fromEntries(columns.map(([name, inner]) => [name, (inner as Value[])[i] ?? null]))));
    }
    return [fromObject(state, value)];
  }
  if (value.every(plain)) return [fromValues(state, value.map(scalar))];
  return value.flatMap(inner => fromJson(state, inner));
}

function json(state: ParserState, end: boolean): Cell[][] {
  const text = state.carry, rows: Cell[][] = [];
  let start = -1, depth = 0, quoted = false, rest = 0;
  const take = (to: number) => {
    const source = text.slice(start, to);
    let value: Value;
    try { value = JSON.parse(source); }
    catch { throw Error(`This is not JSON: ${source.slice(0, 80)}`); }
    if (!state.started && !state.unwrapped && Array.isArray(value) && value.length > 1 && value.every(plain)) state.held = value.map(scalar);
    else {
      if (state.held) { rows.push(fromValues(state, state.held)); state.held = null; }
      // A loop, because one value can hold more rows than a call takes arguments.
      for (const row of fromJson(state, value)) rows.push(row);
    }
    state.started = true; start = -1; rest = to;
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) {
      if (c === '\\') i++;
      else if (c === '"') { quoted = false; if (!depth) take(i + 1); }
      continue;
    }
    if (depth) {
      if (c === '"') quoted = true;
      else if (c === '{' || c === '[') depth++;
      else if ((c === '}' || c === ']') && !--depth) take(i + 1);
      continue;
    }
    const separator = c === ',' || c === ']' && state.unwrapped || /\s/.test(c);
    if (separator) {
      if (start >= 0) take(i);
      if (c === ']') state.unwrapped = false;
      rest = i + 1;
      continue;
    }
    if (start >= 0) continue;
    if (c === '[' && !state.unwrapped) {
      // An array of objects or arrays is a list of rows: read it one element at a time.
      const inner = /\S/.exec(text.slice(i + 1))?.[0];
      if (inner === undefined && !end) break;
      if (inner === '{' || inner === '[') { state.unwrapped = true; rest = i + 1; continue; }
    }
    start = i;
    if (c === '"') quoted = true;
    else if (c === '{' || c === '[') depth = 1;
  }
  if (end && start >= 0) take(text.length);
  state.carry = text.slice(rest);
  if (end && state.held) {
    for (const value of state.held) rows.push(fromValues(state, [value]));
    state.held = null;
  }
  return rows;
}

/** The format of input that starts with TEXT, or null if it is too early to say. */
function detect(text: string, end: boolean): Format | null {
  const first = text.replace(/^\s+/, '');
  if (!first) return null;
  if (first[0] === '{' || first[0] === '[') return 'json';
  const line = first.indexOf('\n');
  if (line < 0 && !end) return null;
  const head = line < 0 ? first : first.slice(0, line);
  return head.includes('\t') ? 'tsv' : head.includes(',') || head[0] === '"' ? 'csv' : 'words';
}

/** The rows TEXT completes. STATE keeps what is left. */
export function feed(state: ParserState, text: string, end: boolean): Cell[][] {
  state.carry += state.started || state.carry ? text : text.replace(/^﻿/, '');
  state.format ??= detect(state.carry, end);
  if (!state.format) return [];
  const rows = state.format === 'json' ? json(state, end) : delimited(state, end);
  if (state.carry.length > CARRY_LIMIT)
    throw Error(state.format === 'json'
      ? 'One JSON value is longer than 256 KB. Send an array of objects, or one value on each line.'
      : 'One row is longer than 256 KB');
  return rows;
}

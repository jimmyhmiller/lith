import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {Window} from 'happy-dom';

const runtime = readFileSync('sdk/runtime.js', 'utf8');
const worker = readFileSync('build/packages/charts/index.js', 'utf8');

function boot(state = {}) {
  const c = vm.createContext({});
  vm.runInContext(runtime, c);
  vm.runInContext(worker, c);
  const send = request => JSON.parse(vm.runInContext(`__lithDispatch(${JSON.stringify(request)})`, c));
  send({op: 'init', state});
  return send;
}

let streams = 0;
/** One `lith pipe`: PIECES of text to a worker, the last with the end of the input. */
function pipe(send, args, pieces, {project = 'P1'} = {}) {
  const workspace = {id: project, directory: '/tmp', index: 0, panes: []}, stream = `S${++streams}`, updates = [];
  const step = (sequence, text, end) => {
    const reply = send({op: 'invoke', command: 'charts.pipe', workspace, argument: {stream, sequence, args, text, end}});
    if (!reply.ok) throw Error(reply.error);
    updates.push(...reply.effects);
    return reply;
  };
  let reply = step(0, '', false);
  pieces.forEach((text, i) => { reply = step(i + 1, text, i === pieces.length - 1); });
  const load = id => send({op: 'invoke', command: 'charts.load', workspace, argument: {id}}).result;
  return {reply, updates, load, step, chart: load(reply.result.chart)};
}
const rows = (text, args = []) => { const {chart} = pipe(boot(), args, [text]); return [chart.columns, chart.rows]; };

test('CSV, TSV, spaced columns and bare numbers become rows', () => {
  assert.deepEqual(rows('name,ms\na,1.5\nb,2e3\n'), [['name', 'ms'], [['a', 1.5], ['b', 2000]]]);
  assert.deepEqual(rows('"say ""hi"", all",ms\n"a\nb", 3\n'), [['say "hi", all', 'ms'], [['a\nb', 3]]]);
  assert.deepEqual(rows('a\tb\r\n1\t2\r\n'), [['a', 'b'], [[1, 2]]]);
  assert.deepEqual(rows('   5 apple\n  12 pear\n'), [['column 1', 'column 2'], [[5, 'apple'], [12, 'pear']]]);
  assert.deepEqual(rows('3\n1\n\n4'), [['value'], [[3], [1], [4]]]);
  assert.deepEqual(rows('cpu\n12%\nNaN\n-\n'), [['cpu'], [[12], [null], [null]]]);
  assert.deepEqual(rows('2026-12-03 16:00 5\n2026-12-03 16:01 6\n')[1], [['2026-12-03 16:00', 5], ['2026-12-03 16:01', 6]]);
  assert.deepEqual(rows('2020,2021\n1,2\n', ['--header', 'yes']), [['2020', '2021'], [[1, 2]]]);
});

test('JSON lines, arrays, pretty-printed objects and columns become rows', () => {
  assert.deepEqual(rows('{"t":1,"v":2}\n{"t":2,"v":3,"w":4}\n'), [['t', 'v', 'w'], [[1, 2], [2, 3, 4]]]);
  assert.deepEqual(rows('[\n  {"a": "x", "n": 1},\n  {"a": "y]", "n": null}\n]'), [['a', 'n'], [['x', 1], ['y]', null]]]);
  assert.deepEqual(rows('{\n "a": {"b": 1}\n}\n{\n "a": {"b": true}\n}'), [['a.b'], [[1], [1]]]);
  assert.deepEqual(rows('[1,2]\n[3,4]\n'), [['column 1', 'column 2'], [[1, 2], [3, 4]]]);
  assert.deepEqual(rows('[1, 2, 3]'), [['value'], [[1], [2], [3]]]);
  assert.deepEqual(rows('{"x":[1,2],"y":[3,4]}'), [['x', 'y'], [[1, 3], [2, 4]]]);
  assert.throws(() => rows('{oops}\n'), /This is not JSON: \{oops\}/);
});

test('where the text is split makes no difference', () => {
  for (const text of ['"a ""b""",n\n"x,\n1",2\n', '[{"a":"\\"]","n":1},{"a":"é","n":-2.5e3}]', '  1 2\n 3 4', '[1,2]\n[3,4]', '{"x":[1,2],"y":[3,4]}', '1\r\n22\r\n']) {
    const whole = rows(text), {chart} = pipe(boot(), [], [...text, '']);
    assert.deepEqual([chart.columns, chart.rows], whole, text);
  }
});

test('a stream opens its chart without taking the keyboard, then sends only what is new', () => {
  const {updates} = pipe(boot(), ['--title', 'Build times'], ['a,b\n1,2\n', '3,4\n', '']);
  assert.deepEqual(updates[0], {op: 'html', id: 'build-times', title: 'Build times', path: 'chart.html', flow: true, background: true});
  assert.equal(updates[1].value.reset, true);
  assert.deepEqual(updates[2].value.rows, [[3, 4]]);
  assert.equal(updates[2].value.revision, updates[1].value.revision + 1);
  assert.equal(updates[3].value.done, true);
  assert.equal(pipe(boot(), ['--reveal'], ['1\n']).updates[0].background, false);
});

test('the old chart stays until the new data comes, and survives a command that had none', () => {
  const send = boot();
  pipe(send, [], ['1\n2\n']);
  assert.throws(() => pipe(send, [], ['']), /no rows/);
  const second = pipe(send, [], ['9\n']);
  assert.deepEqual(second.chart.rows, [[9]]);
  const more = pipe(send, ['--append'], ['10\n']);
  assert.deepEqual(more.chart.rows, [[9], [10]]);
  assert.equal(more.chart.total, 2);
});

test('appending matches a repeated header and refuses a different one', () => {
  const send = boot();
  pipe(send, [], ['a,b\n1,2\n']);
  assert.deepEqual(pipe(send, ['--append'], ['a,b\n3,4\n']).chart.rows, [[1, 2], [3, 4]]);
  assert.throws(() => pipe(send, ['--append'], ['a,c\n5,6\n']), /The columns are a, c, but the chart has a, b/);
});

test('a repeated piece counts once, even after the worker restarts in the middle of a row', () => {
  let send = boot();
  const workspace = {id: 'P1', directory: '/tmp', index: 0, panes: []};
  const step = (sequence, text, end = false) => send({op: 'invoke', command: 'charts.pipe', workspace, argument: {stream: 'R', sequence, args: [], text, end}});
  step(0, '');
  const saved = step(1, 'a,b\n1,2\n3,').state;
  send = boot(saved);
  assert.equal(step(1, 'a,b\n1,2\n3,').result.rows, 1);
  assert.equal(step(2, '4\n', true).result.rows, 2);
  assert.match(step(9, '5\n').error, /lost/);
  assert.deepEqual(send({op: 'invoke', command: 'charts.load', workspace, argument: {id: 'chart'}}).result.rows, [[1, 2], [3, 4]]);
});

test('projects and chart ids are kept apart, and a second sender takes over', () => {
  const send = boot();
  const first = pipe(send, [], ['1\n'], {project: 'P1'});
  pipe(send, [], ['2\n'], {project: 'P2'});
  assert.deepEqual(first.load('chart').rows, [[1]]);
  pipe(send, [], ['3\n'], {project: 'P1'});
  assert.throws(() => first.step(2, '4\n', false), /Another command is now sending/);
});

test('only the last rows are kept, and the count says how many there were', () => {
  const {chart} = pipe(boot(), ['--last', '3'], ['1\n2\n3\n', '4\n5\n']);
  assert.deepEqual(chart.rows, [[3], [4], [5]]);
  assert.equal(chart.total, 5);
  const big = pipe(boot(), [], [Array.from({length: 25000}, (_, i) => i).join('\n')]).chart;
  assert.equal(big.rows.length, 10000);
  assert.equal(big.total, 25000);
});

test('storage never overflows: the charts updated longest ago give up their data', () => {
  const send = boot(), line = Array.from({length: 2900}, () => `${'x'.repeat(100)},123456\n`).join('');
  const ids = ['a', 'b', 'c', 'd'].map(id => pipe(send, ['--id', id], [line]));
  assert.equal(ids[0].load('a'), null);
  assert.equal(ids[3].load('d').rows.length, 2900);
  assert.ok(JSON.stringify(ids[3].reply.state).length < 1048576);
});

test('mistakes in the options are explained before any data is read', () => {
  const bad = (...args) => { try { pipe(boot(), args, ['1\n']); } catch (error) { return error.message; } throw Error('accepted'); };
  assert.match(bad('--color', 'red'), /Unknown option --color[^]*--title TEXT/);
  assert.match(bad('--type', 'pie'), /--type must be one of line, area, bar, scatter, histogram, not pie/);
  assert.match(bad('--last', '0'), /--last must be a whole number above 0/);
  assert.match(bad('--title'), /--title needs a value/);
});

const settle = async (window, ready) => {
  for (let i = 0; i < 200; i++) { if (ready()) return; await new Promise(done => setTimeout(done, 5)); }
  throw Error(`Page condition timed out: ${window.document.body.textContent}`);
};
async function page(t, chart, id = 'chart') {
  const window = new Window({url: 'file:///extension/chart.html', width: 680, height: 460, settings: {disableJavaScriptFileLoading: true}});
  t.after(() => window.happyDOM.close());
  window.document.write(readFileSync('packages/charts/chart.html', 'utf8').replace(/<script[^>]*><\/script>/g, ''));
  const calls = [];
  window.lithCanvasPaneId = id;
  window.lithPanel = {async command(command, argument) { calls.push([command, JSON.parse(JSON.stringify(argument))]); return command === 'charts.load' ? structuredClone(chart.current) : null; }};
  window.eval(readFileSync('build/packages/charts/page.js', 'utf8'));
  const doc = window.document;
  await settle(window, () => doc.querySelector('#plot svg') || !doc.querySelector('#empty').hidden || doc.querySelector('#notes').textContent);
  return {window, doc, calls, texts: () => [...doc.querySelectorAll('svg text')].map(node => node.textContent), update: detail => window.dispatchEvent(new window.CustomEvent('lith-panel-update', {detail}))};
}
const drawn = (t, args, text, id) => page(t, {current: pipe(boot(), args, [text]).chart}, id);

test('an empty chart says how to fill it', async t => {
  const {doc} = await page(t, {current: null}, 'load');
  assert.equal(doc.querySelector('#how').textContent, 'COMMAND | lith pipe lith.charts --id load');
});

test('numbers draw as a line, names as bars, and every series is in the legend', async t => {
  const line = await drawn(t, [], 'time,cpu,mem\n2026-12-03T10:00,5,50\n2026-12-03T10:05,9,52\n2026-12-03T10:10,7,55\n');
  assert.equal(line.doc.querySelectorAll('path.line').length, 2);
  assert.deepEqual([...line.doc.querySelectorAll('#legend span')].map(node => node.textContent), ['cpu', 'mem']);
  assert.match(line.doc.querySelector('#status').textContent, /^3 rows · finished /);
  const bars = await drawn(t, [], '   5 apple\n  12 pear\n');
  assert.equal(bars.doc.querySelectorAll('path.bars').length, 1);
  assert.ok(bars.texts().includes('apple') && bars.texts().includes('12'));
  assert.equal(bars.doc.querySelectorAll('#legend button').length, 0);
});

test('a label column splits repeated times into series, as --by does', async t => {
  const text = 'time,host,ms\n10:00,a,1\n10:00,b,2\n10:01,a,3\n10:01,b,4\n';
  for (const args of [[], ['--by', 'host']]) {
    const {doc} = await drawn(t, args, text);
    assert.deepEqual([...doc.querySelectorAll('#legend span')].map(node => node.textContent), ['a', 'b']);
    assert.equal(doc.querySelectorAll('path.line').length, 2);
  }
});

test('every chart type draws every shape of data without a bad number', async t => {
  const data = ['1\n2\n3\n', '5\n', '0\n0\n', '-3\n4\n-5\n', 'a,b\nx,1\ny,-2\nz,\n', 'x,y\n1,1000000\n2,2500000\n3,\n5,1\n', 'ts,v\n1764777600,1e-9\n1764781200,2e-9\n',
    'day,v\n2020-01-01,1\n2026-01-01,2\n', Array.from({length: 3000}, (_, i) => `${i},${Math.sin(i)}`).join('\n')];
  for (const type of ['line', 'area', 'bar', 'scatter', 'histogram']) for (const text of data) {
    const {doc} = await drawn(t, ['--type', type], text);
    const root = doc.querySelector('#plot svg');
    assert.ok(root, `${type} of ${text.slice(0, 30)}`);
    assert.doesNotMatch(root.outerHTML, /NaN|Infinity|undefined/, `${type} of ${text.slice(0, 30)}`);
  }
});

test('new rows are drawn as they come, and a missed update reads everything again', async t => {
  const source = {current: pipe(boot(), [], ['1\n2\n']).chart};
  const {window, doc, calls, update} = await page(t, source);
  const before = doc.querySelector('path.line').getAttribute('d'), {revision} = source.current;
  update({revision: revision + 1, columns: ['value'], rows: [[8]], kept: 3, total: 3, updated: Date.now(), done: false, reset: false});
  await settle(window, () => doc.querySelector('path.line').getAttribute('d') !== before);
  assert.match(doc.querySelector('#status').textContent, /^3 rows · receiving/);
  assert.equal(calls.length, 1);
  source.current = {...source.current, rows: [[1]], total: 900, revision: revision + 7};
  update({revision: revision + 7, columns: ['value'], rows: [[1]], kept: 1, total: 900, updated: Date.now(), done: true, reset: false});
  await settle(window, () => /^Last 1 of 900 rows/.test(doc.querySelector('#status').textContent));
  assert.equal(calls.length, 2);
});

test('the arrow keys read out values, the legend hides a series, and a type choice is kept', async t => {
  const {window, doc, calls} = await drawn(t, [], 'x,a,b\n1,10,20\n2,30,40\n');
  const press = key => doc.querySelector('#plot svg').dispatchEvent(new window.KeyboardEvent('keydown', {key, bubbles: true}));
  press('ArrowRight'); press('ArrowRight');
  assert.deepEqual([...doc.querySelectorAll('#tip div')].map(node => node.textContent), ['x 2', '30a', '40b']);
  press('Escape');
  assert.equal(doc.querySelector('#tip').hidden, true);
  const second = doc.querySelectorAll('path.line')[1].getAttribute('stroke');
  doc.querySelector('#legend button').click();
  await settle(window, () => doc.querySelectorAll('path.line').length === 1);
  assert.equal(doc.querySelector('path.line').getAttribute('stroke'), second);
  const picker = doc.querySelector('#type');
  picker.value = 'area'; picker.dispatchEvent(new window.Event('change'));
  await settle(window, () => doc.querySelector('path.wash'));
  assert.deepEqual(calls.at(-1), ['charts.type', {id: 'chart', type: 'area'}]);
  picker.value = 'table'; picker.dispatchEvent(new window.Event('change'));
  await settle(window, () => doc.querySelectorAll('td').length === 6);
});

test('a column that is not there is named, with the ones that are', async t => {
  const {doc} = await drawn(t, ['--y', 'latency'], 'x,ms\n1,2\n');
  assert.match(doc.querySelector('#notes').textContent, /There is no column “latency”. The columns are x, ms./);
});

test('names from the data are shown as text', async t => {
  const {doc} = await drawn(t, [], 'x,<img src=x>,b\n1,2,3\n2,3,4\n');
  assert.equal(doc.querySelectorAll('img').length, 0);
  assert.equal(doc.querySelector('#legend span').textContent, '<img src=x>');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
import {Window} from 'happy-dom';

const runtime = readFileSync('sdk/runtime.js', 'utf8');
const worker = readFileSync('build/packages/hackernews/index.js', 'utf8');

function boot(state = {}) {
  const c = vm.createContext({});
  vm.runInContext(runtime, c);
  vm.runInContext(worker, c);
  const send = request => JSON.parse(vm.runInContext(`__lithDispatch(${JSON.stringify(request)})`, c));
  send({op: 'init', state});
  return send;
}

test('the palette command opens the packaged page', () => {
  const send = boot();
  const reply = send({op: 'invoke', command: 'hackernews.open'});
  assert.equal(reply.ok, true);
  assert.equal(reply.effects[0].path, 'hackernews.html');
  assert.equal(reply.effects[0].id, 'feed');
});

test('feed choice persists and unknown feeds are rejected', () => {
  const send = boot();
  assert.deepEqual(send({op: 'invoke', command: 'hackernews.state'}).result, {feed: 'top', visited: []});
  const saved = send({op: 'invoke', command: 'hackernews.feed', argument: 'ask'});
  assert.equal(saved.state.feed, 'ask');
  const bad = send({op: 'invoke', command: 'hackernews.feed', argument: 'nope'});
  assert.equal(bad.ok, false);
  assert.match(bad.error, /Unknown feed/);
  assert.equal(boot(saved.state)({op: 'invoke', command: 'hackernews.state'}).result.feed, 'ask');
});

test('visiting opens a web pane and records the story once, most recent last', () => {
  const send = boot({visited: [1, 2]});
  const reply = send({op: 'invoke', command: 'hackernews.visit', argument: {id: 1, url: 'https://example.com/a', title: 'A'}});
  assert.equal(reply.ok, true);
  assert.deepEqual(reply.effects[0], {op: 'web', url: 'https://example.com/a', title: 'A'});
  assert.deepEqual(reply.state.visited, [2, 1]);
  assert.deepEqual(reply.result, [2, 1]);
});

test('visiting rejects non-HTTP URLs without recording them', () => {
  const send = boot();
  const reply = send({op: 'invoke', command: 'hackernews.visit', argument: {id: 3, url: 'file:///etc/passwd', title: 'x'}});
  assert.equal(reply.ok, false);
  assert.deepEqual(reply.effects, []);
  assert.deepEqual(reply.state.visited ?? [], []);
});

test('the visited list is bounded', () => {
  const send = boot({visited: Array.from({length: 1000}, (_, i) => i)});
  const reply = send({op: 'invoke', command: 'hackernews.visit', argument: {id: 5000, url: 'https://example.com', title: 'x'}});
  assert.equal(reply.state.visited.length, 1000);
  assert.equal(reply.state.visited[0], 1);
  assert.equal(reply.state.visited.at(-1), 5000);
});

const wait = async predicate => {
  for (let i = 0; i < 200; i++) { if (predicate()) return; await new Promise(r => setTimeout(r, 5)); }
  throw Error('Page condition timed out');
};

async function page(t, {feeds, items, saved = {feed: 'top', visited: []}, failing = new Set()}) {
  const window = new Window({url: 'file:///extension/hackernews.html', settings: {disableJavaScriptFileLoading: true, disableCSSFileLoading: true}});
  const calls = [], requests = [];
  window.document.write(readFileSync('packages/hackernews/hackernews.html', 'utf8').replace(/<script[^>]*><\/script>/g, ''));
  window.fetch = async url => {
    requests.push(url);
    const path = new URL(url).pathname.replace(/^\/v0\//, '').replace(/\.json$/, '');
    const id = Number(path.split('/')[1]);
    if (path.startsWith('item/') && failing.has(id)) return {ok: false, status: 503, json: async () => null};
    const body = path.endsWith('stories') ? feeds[path.slice(0, -'stories'.length)] : items[id];
    if (body === undefined) return {ok: false, status: 404, json: async () => null};
    return {ok: true, status: 200, json: async () => structuredClone(body)};
  };
  window.lithPanel = {async command(command, argument) {
    calls.push([command, argument === undefined ? undefined : JSON.parse(JSON.stringify(argument))]);
    if (command === 'hackernews.state') return structuredClone(saved);
    if (command === 'hackernews.feed') return null;
    if (command === 'hackernews.visit') return [...saved.visited, argument.id];
    throw Error(command);
  }};
  window.eval(readFileSync('build/packages/hackernews/page.js', 'utf8'));
  t.after(() => window.happyDOM.close());
  const doc = window.document;
  const titles = () => [...doc.querySelectorAll('#stories .title')].map(a => a.textContent);
  return {window, doc, calls, requests, titles};
}

const now = () => Math.floor(Date.now() / 1000);
const story = (id, extra = {}) => ({id, type: 'story', by: 'pg', time: now() - 7200, title: `Story ${id}`, url: `https://www.example.com/${id}`, score: 10 * id, descendants: id, ...extra});

test('the page shows the saved feed with ranks, domains and discussion counts', async t => {
  const {doc, titles} = await page(t, {
    feeds: {top: [1, 2, 3], ask: [9]},
    items: {1: story(1), 2: story(2, {dead: true}), 3: story(3, {url: undefined, descendants: 0}), 9: story(9)},
  });
  await wait(() => titles().length);
  assert.deepEqual(titles(), ['Story 1', 'Story 3']);
  const first = doc.querySelector('#stories .story');
  assert.equal(first.querySelector('.rank').textContent, '1.');
  assert.equal(first.querySelector('.domain').textContent, 'example.com');
  assert.equal(first.querySelector('.meta').textContent, '10 points · by pg · 2h ago·1 comment');
  const second = doc.querySelectorAll('#stories .story')[1];
  assert.equal(second.querySelector('.title').getAttribute('href'), 'https://news.ycombinator.com/item?id=3');
  assert.equal(second.querySelector('.comments').textContent, 'discuss');
  assert.equal(doc.querySelector('.tab.current').textContent, 'Top');
  assert.match(doc.querySelector('#status').textContent, /^Updated/);
});

test('switching feeds saves the choice and replaces the list', async t => {
  const {doc, calls, titles} = await page(t, {feeds: {top: [1], ask: [9]}, items: {1: story(1), 9: story(9)}});
  await wait(() => titles().length);
  [...doc.querySelectorAll('.tab')].find(b => b.textContent === 'Ask').click();
  await wait(() => titles()[0] === 'Story 9');
  assert.deepEqual(calls.find(([c]) => c === 'hackernews.feed'), ['hackernews.feed', 'ask']);
  assert.equal(doc.querySelector('.tab.current').textContent, 'Ask');
});

test('clicking a story opens it through the extension and dims it', async t => {
  const {doc, calls, titles} = await page(t, {feeds: {top: [1]}, items: {1: story(1)}});
  await wait(() => titles().length);
  doc.querySelector('.title').click();
  await wait(() => doc.querySelector('.story').classList.contains('visited'));
  assert.deepEqual(calls.at(-1), ['hackernews.visit', {id: 1, url: 'https://www.example.com/1', title: 'Story 1'}]);
  doc.querySelector('.comments').click();
  await wait(() => calls.length === 3);
  assert.deepEqual(calls.at(-1), ['hackernews.visit', {id: 1, url: 'https://news.ycombinator.com/item?id=1', title: 'HN: Story 1'}]);
});

test('jobs omit points and comments', async t => {
  const {doc, titles} = await page(t, {
    saved: {feed: 'job', visited: []}, feeds: {job: [4]}, items: {4: story(4, {type: 'job', by: undefined, score: 1})},
  });
  await wait(() => titles().length);
  assert.equal(doc.querySelector('.meta').textContent, '2h ago');
  assert.equal(doc.querySelector('.comments'), null);
});

test('More pages through the feed thirty stories at a time', async t => {
  const ids = Array.from({length: 45}, (_, i) => i + 1);
  const {doc, titles} = await page(t, {feeds: {top: ids}, items: Object.fromEntries(ids.map(id => [id, story(id)]))});
  await wait(() => titles().length);
  assert.equal(titles().length, 30);
  assert.equal(doc.querySelector('#more').hidden, false);
  doc.querySelector('#more').click();
  await wait(() => titles().length === 45);
  assert.equal(doc.querySelector('#more').hidden, true);
  assert.equal(doc.querySelectorAll('.rank')[44].textContent, '45.');
});

test('failures are reported, not hidden', async t => {
  const {doc, titles} = await page(t, {feeds: {top: [1, 2]}, items: {1: story(1), 2: story(2)}, failing: new Set([2])});
  await wait(() => titles().length);
  assert.deepEqual(titles(), ['Story 1']);
  assert.equal(doc.querySelector('#status').textContent, '1 of 2 stories failed to load.');
  assert(doc.querySelector('#status').classList.contains('error'));
});

test('an unreachable API keeps the error visible', async t => {
  const {doc} = await page(t, {feeds: {}, items: {}});
  await wait(() => doc.querySelector('#status').classList.contains('error'));
  assert.match(doc.querySelector('#status').textContent, /Couldn’t reach Hacker News: .*404/);
});

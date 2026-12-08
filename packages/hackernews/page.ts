import {FEEDS, type Feed} from './feeds';

declare const lithPanel: {command(id: string, argument?: unknown): Promise<any>};

type Item = {
  id: number; type: string; by?: string; time: number; title?: string; url?: string;
  score?: number; descendants?: number; dead?: boolean; deleted?: boolean;
};

const API = 'https://hacker-news.firebaseio.com/v0';
const PAGE_SIZE = 30;
const REFRESH_MS = 5 * 60_000;
const LABELS: Record<Feed, string> = {top: 'Top', new: 'New', best: 'Best', ask: 'Ask', show: 'Show', job: 'Jobs'};

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const tabs = $('tabs'), list = $<HTMLOListElement>('stories'), status = $('status');
const refreshButton = $<HTMLButtonElement>('refresh'), moreButton = $<HTMLButtonElement>('more');

let feed: Feed = 'top';
let ids: number[] = [];
let items = new Map<number, Item>();
let shown = PAGE_SIZE;
let visited = new Set<number>();
let updatedAt = 0;
let error = '';
// A problem outside the feed itself (restoring settings) that a reload doesn't clear.
let warning = '';
let loading = false;
// Each load gets a ticket; responses for a feed the reader has left are dropped.
let ticket = 0;

const itemPage = (id: number) => `https://news.ycombinator.com/item?id=${id}`;

function ago(seconds: number): string {
  const s = Math.max(0, Math.floor(Date.now() / 1000 - seconds));
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
}

function domain(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

async function json<T>(path: string): Promise<T> {
  const response = await fetch(`${API}/${path}.json`, {cache: 'no-store'});
  if (!response.ok) throw Error(`Hacker News responded ${response.status} for ${path}`);
  return response.json() as Promise<T>;
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text = ''): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function link(className: string, text: string, href: string, item: Item, title: string): HTMLAnchorElement {
  const a = el('a', className, text);
  a.href = href;
  a.onclick = event => { event.preventDefault(); visit(item, href, title); };
  return a;
}

function story(item: Item, rank: number): HTMLLIElement {
  const li = el('li', visited.has(item.id) ? 'story visited' : 'story');
  li.dataset.id = String(item.id);
  li.append(el('span', 'rank', `${rank}.`));
  const body = el('div', 'body'), headline = el('div', 'headline');
  const title = item.title ?? '(untitled)', comments = itemPage(item.id);
  headline.append(link('title', title, item.url ?? comments, item, title));
  if (item.url) headline.append(el('span', 'domain', domain(item.url)));
  const meta = el('div', 'meta');
  const parts: string[] = [];
  if (item.type !== 'job') parts.push(`${item.score ?? 0} point${item.score === 1 ? '' : 's'}`);
  if (item.by && item.type !== 'job') parts.push(`by ${item.by}`);
  parts.push(ago(item.time));
  meta.append(el('span', '', parts.join(' · ')));
  if (item.type !== 'job') {
    const count = item.descendants ?? 0;
    meta.append(el('span', 'divider', '·'),
                link('comments', count ? `${count} comment${count === 1 ? '' : 's'}` : 'discuss', comments, item, `HN: ${title}`));
  }
  body.append(headline, meta);
  li.append(body);
  return li;
}

function renderTabs() {
  tabs.replaceChildren(...FEEDS.map(name => {
    const button = el('button', name === feed ? 'tab current' : 'tab', LABELS[name]);
    button.setAttribute('aria-pressed', String(name === feed));
    button.onclick = () => choose(name);
    return button;
  }));
}

function renderStatus() {
  status.classList.toggle('error', !!(error || warning));
  if (error || warning) status.textContent = error || warning;
  else if (loading && !updatedAt) status.textContent = 'Loading…';
  else status.textContent = updatedAt ? `Updated ${ago(updatedAt / 1000)}` : '';
  refreshButton.classList.toggle('spinning', loading);
  refreshButton.disabled = loading;
}

function render() {
  renderTabs();
  const stories = ids.slice(0, shown).map(id => items.get(id)).filter((item): item is Item => !!item && !item.dead && !item.deleted);
  list.replaceChildren(...stories.map((item, i) => story(item, i + 1)));
  moreButton.hidden = shown >= ids.length || !stories.length;
  moreButton.disabled = loading;
  renderStatus();
}

/** Fetches the listed items; failures are counted and reported, not hidden. */
async function fetchItems(wanted: number[]): Promise<{fetched: Map<number, Item>; failed: number}> {
  const fetched = new Map<number, Item>();
  let failed = 0;
  await Promise.all(wanted.map(async id => {
    try {
      const item = await json<Item | null>(`item/${id}`);
      if (item) fetched.set(id, item);
    } catch { failed++; }
  }));
  return {fetched, failed};
}

async function load(reset: boolean) {
  const mine = ++ticket;
  loading = true; error = '';
  if (reset) { ids = []; items = new Map(); shown = PAGE_SIZE; updatedAt = 0; }
  render();
  try {
    const fresh = await json<number[]>(`${feed}stories`);
    if (mine !== ticket) return;
    const {fetched, failed} = await fetchItems(fresh.slice(0, shown));
    if (mine !== ticket) return;
    ids = fresh; items = fetched; updatedAt = Date.now();
    if (failed) error = `${failed} of ${Math.min(shown, fresh.length)} stories failed to load.`;
  } catch (e) {
    if (mine !== ticket) return;
    error = `Couldn’t reach Hacker News: ${(e as Error).message}`;
  } finally {
    if (mine === ticket) { loading = false; render(); }
  }
}

async function more() {
  const mine = ++ticket;
  const wanted = ids.slice(shown, shown + PAGE_SIZE);
  loading = true; error = '';
  render();
  try {
    const {fetched, failed} = await fetchItems(wanted);
    if (mine !== ticket) return;
    for (const [id, item] of fetched) items.set(id, item);
    shown += PAGE_SIZE;
    if (failed) error = `${failed} of ${wanted.length} stories failed to load.`;
  } finally {
    if (mine === ticket) { loading = false; render(); }
  }
}

async function choose(next: Feed) {
  if (next === feed) return load(false);
  feed = next;
  load(true);
  try { await lithPanel.command('hackernews.feed', next); }
  catch (e) { error = `Couldn’t save feed: ${(e as Error).message}`; renderStatus(); }
}

async function visit(item: Item, url: string, title: string) {
  try {
    visited = new Set(await lithPanel.command('hackernews.visit', {id: item.id, url, title}) as number[]);
    list.querySelector(`[data-id="${item.id}"]`)?.classList.add('visited');
  } catch (e) {
    error = `Couldn’t open link: ${(e as Error).message}`; renderStatus();
  }
}

refreshButton.onclick = () => load(false);
moreButton.onclick = () => more();
setInterval(() => { if (!loading) load(false); }, REFRESH_MS);
setInterval(renderStatus, 30_000);
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && !loading && Date.now() - updatedAt > REFRESH_MS) load(false);
});

(async () => {
  try {
    const saved = await lithPanel.command('hackernews.state') as {feed: Feed; visited: number[]};
    feed = saved.feed; visited = new Set(saved.visited);
  } catch (e) {
    warning = `Couldn’t restore settings: ${(e as Error).message}`;
  }
  await load(true);
})();

import {lith, type Json} from '../../sdk/src/index';
import {FEEDS, type Feed} from './feeds';

/** A Hacker News front page. The page fetches the public API itself; the worker
 * keeps the chosen feed and read stories, and opens links as Lith web panes. */
const VISITED_LIMIT = 1000;

const isFeed = (value: unknown): value is Feed => typeof value === 'string' && (FEEDS as readonly string[]).includes(value);
const feed = (): Feed => { const saved = lith.storage.get<string>('feed', 'top'); return isFeed(saved) ? saved : 'top'; };
const visited = (): number[] => lith.storage.get<number[]>('visited', []);

lith.commands.register({id: 'hackernews.open', title: 'Hacker News: Open front page', run() {
  lith.panels.html({id: 'feed', title: 'Hacker News', path: 'hackernews.html', reveal: true,
                    bounds: {x: 40, y: 40, width: 460, height: 680}});
}});

lith.commands.register({id: 'hackernews.state', title: 'Hacker News: State', palette: false,
  run: (): Json => ({feed: feed(), visited: visited()})});

lith.commands.register({id: 'hackernews.feed', title: 'Hacker News: Choose feed', palette: false, run(value) {
  if (!isFeed(value)) throw Error(`Unknown feed ${JSON.stringify(value)}; expected one of ${FEEDS.join(', ')}`);
  lith.storage.set('feed', value);
}});

lith.commands.register({id: 'hackernews.visit', title: 'Hacker News: Open story', palette: false, run(argument) {
  const {id, url, title} = (argument ?? {}) as {id?: unknown; url?: unknown; title?: unknown};
  if (!Number.isSafeInteger(id)) throw Error('Expected a numeric story id');
  if (typeof url !== 'string') throw Error('Expected a story URL');
  lith.web.open(url, typeof title === 'string' && title ? title : 'Hacker News');
  const seen = visited().filter(other => other !== id);
  seen.push(id as number);
  lith.storage.set('visited', seen.slice(-VISITED_LIMIT));
  return seen.slice(-VISITED_LIMIT);
}});

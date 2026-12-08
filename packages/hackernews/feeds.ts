/** Feeds of the public Hacker News API, keyed by the name of their story list. */
export const FEEDS = ['top', 'new', 'best', 'ask', 'show', 'job'] as const;
export type Feed = typeof FEEDS[number];

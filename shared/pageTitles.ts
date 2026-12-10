// Page titles shown in the browser tab. The server keeps these in the
// `pageTitles` table of its data store; these are the defaults it seeds.
export const PAGE_TITLE_KEYS = [
  'login',
  'dashboard',
  'orders',
  'holdings_all',
  'holdings_equity',
  'holdings_mutual_funds',
  'positions',
  'bids',
  'technicals',
  'funds',
  'admin',
  'terminal',
] as const;

export type PageTitleKey = (typeof PAGE_TITLE_KEYS)[number];

export const APP_TITLE = 'Trading Terminal';

export const DEFAULT_PAGE_TITLES: Record<PageTitleKey, string> = {
  login: `Login / ${APP_TITLE}`,
  dashboard: `Dashboard / ${APP_TITLE}`,
  orders: `Orders / ${APP_TITLE}`,
  holdings_all: `All holdings / ${APP_TITLE}`,
  holdings_equity: `Equity holdings / ${APP_TITLE}`,
  holdings_mutual_funds: `Mutual fund holdings / ${APP_TITLE}`,
  positions: `Positions / ${APP_TITLE}`,
  bids: `IPO & Bids / ${APP_TITLE}`,
  technicals: `Technicals / ${APP_TITLE}`,
  funds: `Funds / ${APP_TITLE}`,
  admin: `Admin / ${APP_TITLE}`,
  terminal: `Terminal / ${APP_TITLE}`,
};

export const PAGE_TITLE_MAX_LENGTH = 120;

export function isPageTitleKey(key: string): key is PageTitleKey {
  return (PAGE_TITLE_KEYS as readonly string[]).includes(key);
}

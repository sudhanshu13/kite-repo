import { useEffect, useState } from 'react';
import { DEFAULT_PAGE_TITLES, type PageTitleKey } from '../../shared/pageTitles.ts';

type TitleMap = Record<PageTitleKey, string>;

let cached: TitleMap | null = null;
const listeners = new Set<(titles: TitleMap) => void>();

/** Replace the shared title table (e.g. after an admin edits a title). */
export function setPageTitles(titles: TitleMap) {
  cached = titles;
  listeners.forEach((fn) => fn(titles));
}

async function loadPageTitles() {
  try {
    const res = await fetch('/api/page-titles', { credentials: 'include' });
    if (!res.ok) return;
    const body = (await res.json()) as { titles?: TitleMap };
    if (body.titles) setPageTitles({ ...DEFAULT_PAGE_TITLES, ...body.titles });
  } catch {
    // Keep the defaults if the server can't be reached
  }
}

/** The page title table, loaded once from the server. */
export function usePageTitles(): TitleMap {
  const [titles, setTitles] = useState<TitleMap>(cached ?? DEFAULT_PAGE_TITLES);
  useEffect(() => {
    listeners.add(setTitles);
    if (!cached) void loadPageTitles();
    return () => {
      listeners.delete(setTitles);
    };
  }, []);
  return titles;
}

/** Sets document.title for the given page from the title table. */
export function usePageTitle(key: PageTitleKey) {
  const titles = usePageTitles();
  const title = titles[key] || DEFAULT_PAGE_TITLES[key];
  useEffect(() => {
    document.title = title;
  }, [title]);
}

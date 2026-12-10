import { useEffect, useState } from 'react';
import {
  DEFAULT_PAGE_TITLES,
  PAGE_TITLE_KEYS,
  PAGE_TITLE_MAX_LENGTH,
  type PageTitleKey,
} from '../../shared/pageTitles.ts';
import { apiFetch } from '../utils/api.ts';
import { setPageTitles, usePageTitles } from '../utils/usePageTitle.ts';

const PAGE_LABELS: Record<PageTitleKey, string> = {
  login: 'Login',
  dashboard: 'Dashboard',
  orders: 'Orders',
  holdings_all: 'Holdings › All',
  holdings_equity: 'Holdings › Equity',
  holdings_mutual_funds: 'Holdings › Mutual funds',
  positions: 'Positions',
  bids: 'IPO & Bids',
  technicals: 'Technicals',
  funds: 'Funds',
  admin: 'Admin',
  terminal: 'Terminal',
};

/** Admin table for editing the browser tab title of every page. */
export function PageTitlesEditor({ onNotify }: { onNotify: (text: string) => void }) {
  const titles = usePageTitles();
  const [drafts, setDrafts] = useState<Record<PageTitleKey, string>>(titles);
  const [savingKey, setSavingKey] = useState<PageTitleKey | null>(null);

  useEffect(() => {
    setDrafts(titles);
  }, [titles]);

  async function save(key: PageTitleKey, value: string) {
    setSavingKey(key);
    try {
      const res = await apiFetch(`/api/admin/page-titles/${key}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: value }),
      });
      const body = (await res.json()) as { titles?: Record<PageTitleKey, string>; error?: string };
      if (!res.ok || !body.titles) {
        onNotify(body.error ?? 'Could not save the page title.');
        return;
      }
      setPageTitles(body.titles);
      onNotify(`${PAGE_LABELS[key]} title saved.`);
    } catch {
      onNotify('Could not reach the server to save the page title.');
    } finally {
      setSavingKey(null);
    }
  }

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-[15px] font-semibold text-[var(--color-text-default)]">Page titles</h2>
        <p className="text-[12px] text-[#9B9B9B]">
          The browser tab title for each page. Clear a title and save to reset it to the default.
        </p>
      </div>
      <div className="overflow-x-auto border-t border-b border-[#EEEEEE] dark:border-[#282828]">
        <table className="w-full text-[13px] text-left border-collapse">
          <thead>
            <tr className="border-b border-[#EEEEEE] dark:border-[#282828] text-[12px] text-[#9B9B9B]">
              <th className="py-2.5 px-3 font-normal w-[140px]">Page</th>
              <th className="py-2.5 px-3 font-normal">Title</th>
              <th className="py-2.5 px-3 font-normal text-right w-[100px]">Action</th>
            </tr>
          </thead>
          <tbody>
            {PAGE_TITLE_KEYS.map((key) => {
              const changed = drafts[key] !== titles[key];
              return (
                <tr key={key} className="border-b border-[#F3F3F3] dark:border-[#232323] last:border-b-0">
                  <td className="py-2 px-3 text-[var(--color-text-default)]">{PAGE_LABELS[key]}</td>
                  <td className="py-2 px-3">
                    <input
                      type="text"
                      value={drafts[key]}
                      maxLength={PAGE_TITLE_MAX_LENGTH}
                      placeholder={DEFAULT_PAGE_TITLES[key]}
                      aria-label={`${PAGE_LABELS[key]} page title`}
                      onChange={(e) => setDrafts((d) => ({ ...d, [key]: e.target.value }))}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && changed) void save(key, drafts[key]);
                      }}
                      className="w-full h-[30px] px-2.5 text-[12px] bg-[var(--color-bg-default)] border border-[var(--color-border-default)] rounded-[3px] text-[var(--color-text-default)] focus:outline-none focus:border-[var(--color-border-6)]"
                    />
                  </td>
                  <td className="py-2 px-3 text-right">
                    <button
                      type="button"
                      disabled={!changed || savingKey === key}
                      onClick={() => void save(key, drafts[key])}
                      className="h-[28px] px-3 text-[12px] rounded-[3px] bg-[#4184f3] text-white disabled:opacity-40 cursor-pointer disabled:cursor-default"
                    >
                      {savingKey === key ? 'Saving…' : 'Save'}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}

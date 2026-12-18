import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  AlignCenter,
  Briefcase,
  Check,
  ChevronDown,
  ChevronUp,
  Ellipsis,
  Layers,
  Loader2,
  Plus,
  PlusCircle,
  Search,
  SlidersVertical,
  Trash,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  searchInstruments,
  type SearchCategoryFilter,
} from '../../shared/derivatives.ts';
import type {
  Holding,
  Instrument,
  MarketQuote,
  OrderSide,
  WatchlistSignalsMap,
} from '../../shared/types.ts';
import { apiFetch } from '../utils/api.ts';
import { formatPrice, getChangeColorClass, getSignalTextClass } from '../utils/format.ts';

function KiteGroupChevronIcon({ collapsed, className = 'w-[15px] h-[15px]' }: { collapsed: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={`ui-icon ${className ?? ''}`} aria-hidden="true">
      {collapsed ? (
        <path
          d="M4.25 6.25L8 10L11.75 6.25"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M4.25 9.75L8 6L11.75 9.75"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

function KiteGroupMaximizeIcon({ maximized, className = 'w-[15px] h-[15px]' }: { maximized: boolean; className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={`ui-icon ${className ?? ''}`} aria-hidden="true">
      {maximized ? (
        <>
          <path d="M5.75 3V4.85C5.75 5.35 5.35 5.75 4.85 5.75H3" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M13 5.75H11.15C10.65 5.75 10.25 5.35 10.25 4.85V3" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M10.25 13V11.15C10.25 10.65 10.65 10.25 11.15 10.25H13" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M3 10.25H4.85C5.35 10.25 5.75 10.65 5.75 11.15V13" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
        </>
      ) : (
        <>
          <path d="M3 5.75V3.9C3 3.4 3.4 3 3.9 3H5.75" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M10.25 3H12.1C12.6 3 13 3.4 13 3.9V5.75" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M13 10.25V12.1C13 12.6 12.6 13 12.1 13H10.25" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
          <path d="M5.75 13H3.9C3.4 13 3 12.6 3 12.1V10.25" stroke="currentColor" strokeWidth="1.45" strokeLinecap="round" strokeLinejoin="round" />
        </>
      )}
    </svg>
  );
}

function KiteGroupEditIcon({ className = 'w-[15px] h-[15px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={`ui-icon ${className ?? ''}`} aria-hidden="true">
      <path
        d="M10.35 2.85a1.2 1.2 0 0 1 1.7 0l.85.85a1.2 1.2 0 0 1 0 1.7L6.7 11.6l-2.65.45.45-2.65 5.85-6.55Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3.5 14H12.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

function KiteGroupMoreIcon({ className = 'w-[15px] h-[15px]' }: { className?: string }) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" className={`ui-icon ${className ?? ''}`} aria-hidden="true">
      <circle cx="8" cy="3.75" r="1.15" />
      <circle cx="8" cy="8" r="1.15" />
      <circle cx="8" cy="12.25" r="1.15" />
    </svg>
  );
}

interface MarketWatchProps {
  instruments: Instrument[];
  quotes: Record<number, MarketQuote>;
  signals: WatchlistSignalsMap;
  holdings?: Holding[];
  watchlists: Record<string, number[]>;
  activeWatchlistId: string;
  selectedToken: number;
  onSelectWatchlist: (id: string) => void;
  onSelectSymbolForTechnicals: (token: number) => void;
  onUpdateWatchlist: (watchlistId: string, tokens: number[]) => void;
  onOpenOrderModal: (token: number, side: OrderSide) => void;
  onMergeDiscoveredInstruments?: (
    instruments: Instrument[],
    quotes: MarketQuote[],
  ) => void;
}

interface WatchlistGroup {
  id: string;
  name: string;
  tokens: number[];
  isCustom?: boolean;
}

type SortMode = 'default' | 'az' | 'change' | 'ltp';

const STORAGE_KEY = 'kite_watchlist_groups_v1';

function loadSavedGroups(): Record<string, WatchlistGroup[]> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, WatchlistGroup[]>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveGroups(map: Record<string, WatchlistGroup[]>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(map));
  } catch {
    // ignore storage quota errors
  }
}

function buildDefaultGroups(
  watchlistId: string,
  tokens: number[],
  instrumentMap: Map<number, Instrument>,
): WatchlistGroup[] {
  if (tokens.length === 0) {
    return [{ id: `wl-${watchlistId}-default`, name: 'Default', tokens: [] }];
  }

  const indexOrFno: number[] = [];
  const banking: number[] = [];
  const primary: number[] = [];

  for (const token of tokens) {
    const inst = instrumentMap.get(token);
    if (!inst) {
      primary.push(token);
      continue;
    }
    if (
      inst.isIndex ||
      inst.exchange === 'INDICES' ||
      inst.exchange === 'NFO' ||
      inst.exchange === 'BFO'
    ) {
      indexOrFno.push(token);
    } else if (inst.sector === 'Banking') {
      banking.push(token);
    } else {
      primary.push(token);
    }
  }

  const groups: WatchlistGroup[] = [];
  if (indexOrFno.length > 0) {
    groups.push({ id: `wl-${watchlistId}-nifty`, name: 'Nifty', tokens: indexOrFno });
  }
  if (primary.length > 0) {
    groups.push({
      id: `wl-${watchlistId}-default`,
      name: watchlistId === '1' ? 'Default' : `Group ${watchlistId}`,
      tokens: primary,
    });
  }
  if (banking.length > 0) {
    groups.push({ id: `wl-${watchlistId}-banking`, name: 'Banking', tokens: banking });
  }

  if (groups.length === 0) {
    return [{ id: `wl-${watchlistId}-default`, name: 'Default', tokens }];
  }
  return groups;
}

export function MarketWatch({
  instruments,
  quotes,
  signals,
  holdings = [],
  watchlists,
  activeWatchlistId,
  selectedToken,
  onSelectWatchlist,
  onSelectSymbolForTechnicals,
  onUpdateWatchlist,
  onOpenOrderModal,
  onMergeDiscoveredInstruments,
}: MarketWatchProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [searchCategory, setSearchCategory] = useState<SearchCategoryFilter>('all');
  const [searchFocused, setSearchFocused] = useState(false);
  const [isSearchingRemote, setIsSearchingRemote] = useState(false);
  const [expandedDepthToken, setExpandedDepthToken] = useState<number | null>(null);
  const [savedGroupsByWl, setSavedGroupsByWl] = useState<Record<string, WatchlistGroup[]>>(
    () => loadSavedGroups(),
  );
  const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({});
  const [creatingGroup, setCreatingGroup] = useState(false);
  const [newGroupName, setNewGroupName] = useState('');
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupName, setEditingGroupName] = useState('');
  const [maximizedGroupId, setMaximizedGroupId] = useState<string | null>(null);
  const [openGroupMenuId, setOpenGroupMenuId] = useState<string | null>(null);
  const [targetGroupIdForAdd, setTargetGroupIdForAdd] = useState<string | null>(null);
  const [movingToken, setMovingToken] = useState<number | null>(null);
  const [activeLeftTextId, setActiveLeftTextId] = useState<string | null>(null);

  // Display / sort settings popover (3-slider button in search bar)
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [sortMode, setSortMode] = useState<SortMode>('default');
  const [showTechnicalsTag, setShowTechnicalsTag] = useState(false);

  const searchContainerRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const settingsRef = useRef<HTMLDivElement>(null);

  const activeTokens = useMemo(
    () => watchlists[activeWatchlistId] ?? [],
    [watchlists, activeWatchlistId],
  );

  const instrumentMap = useMemo(() => {
    const m = new Map<number, Instrument>();
    for (const inst of instruments) m.set(inst.token, inst);
    return m;
  }, [instruments]);

  const holdingQtyByToken = useMemo(() => {
    const map = new Map<number, number>();
    for (const h of holdings) {
      if (h.quantity > 0) map.set(h.token, h.quantity);
    }
    return map;
  }, [holdings]);

  // Global Ctrl+K / Cmd+K shortcut to focus MarketWatch search
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
        setSearchFocused(true);
      } else if (e.key === 'Escape') {
        setSearchFocused(false);
        setSettingsOpen(false);
        setMovingToken(null);
        setOpenGroupMenuId(null);
        setEditingGroupId(null);
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (
        searchContainerRef.current &&
        !searchContainerRef.current.contains(e.target as Node)
      ) {
        setSearchFocused(false);
      }
      if (settingsRef.current && !settingsRef.current.contains(e.target as Node)) {
        setSettingsOpen(false);
      }
      const target = e.target as HTMLElement | null;
      if (target && !target.closest('[data-mw-group-menu]')) {
        setOpenGroupMenuId(null);
      }
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  // Reconcile active watchlist tokens with persisted or default groups
  const groups = useMemo<WatchlistGroup[]>(() => {
    const customList = savedGroupsByWl[activeWatchlistId];
    const baseGroups =
      customList && customList.length > 0
        ? customList.map((g) => ({
            ...g,
            tokens: g.tokens.filter((t) => activeTokens.includes(t)),
          }))
        : buildDefaultGroups(activeWatchlistId, activeTokens, instrumentMap);

    const assigned = new Set<number>();
    for (const g of baseGroups) {
      for (const t of g.tokens) assigned.add(t);
    }
    const unassigned = activeTokens.filter((t) => !assigned.has(t));
    if (unassigned.length > 0) {
      if (baseGroups.length > 0) {
        baseGroups[0] = {
          ...baseGroups[0],
          tokens: [...baseGroups[0].tokens, ...unassigned],
        };
      } else {
        baseGroups.push({
          id: `wl-${activeWatchlistId}-default`,
          name: 'Default',
          tokens: unassigned,
        });
      }
    }

    if (sortMode === 'default') return baseGroups;

    return baseGroups.map((g) => {
      const sorted = [...g.tokens].sort((a, b) => {
        const instA = instrumentMap.get(a);
        const instB = instrumentMap.get(b);
        const qA = quotes[a];
        const qB = quotes[b];
        if (sortMode === 'az') {
          return (instA?.symbol ?? '').localeCompare(instB?.symbol ?? '');
        }
        if (sortMode === 'change') {
          return (qB?.changePercent ?? 0) - (qA?.changePercent ?? 0);
        }
        return (qB?.ltp ?? 0) - (qA?.ltp ?? 0);
      });
      return { ...g, tokens: sorted };
    });
  }, [savedGroupsByWl, activeWatchlistId, activeTokens, instrumentMap, sortMode, quotes]);

  // Listed futures/options the server found for a query (Angel One scrip master), in its order.
  const [listedResults, setListedResults] = useState<{ q: string; tokens: number[] } | null>(null);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim();
    if (!q) return [];
    if (listedResults && listedResults.q === q && listedResults.tokens.length > 0) {
      const byToken = new Map(instruments.map((i) => [i.token, i]));
      const listed = listedResults.tokens
        .map((t) => byToken.get(t))
        .filter((i): i is Instrument => Boolean(i))
        .filter((i) =>
          searchCategory === 'fut'
            ? i.instrumentType === 'FUT'
            : searchCategory === 'opt'
              ? i.instrumentType === 'CE' || i.instrumentType === 'PE'
              : true,
        );
      if (listed.length > 0) return listed;
    }
    return searchInstruments(instruments, q, {
      category: searchCategory,
      limit: 50,
    });
  }, [instruments, searchQuery, searchCategory, listedResults]);

  // Live NSE/BSE discovery for any Indian listed stock or ETF beyond the built-in catalog
  useEffect(() => {
    const q = searchQuery.trim();
    if (
      !searchFocused ||
      q.length < 2
    ) {
      setIsSearchingRemote(false);
      return;
    }

    let cancelled = false;
    setIsSearchingRemote(true);

    const timer = setTimeout(async () => {
      try {
        const res = await apiFetch(
          `/api/instruments?q=${encodeURIComponent(q)}&category=${encodeURIComponent(searchCategory)}&live=1`,
        );
        if (cancelled) return;
        if (res.ok) {
          const data = (await res.json()) as {
            instruments?: Instrument[];
            quotes?: MarketQuote[];
            listedContracts?: boolean;
          };
          if (!cancelled) {
            setListedResults(
              data.listedContracts && Array.isArray(data.instruments)
                ? { q, tokens: data.instruments.map((i) => i.token) }
                : null,
            );
          }
          if (!cancelled && onMergeDiscoveredInstruments) {
            onMergeDiscoveredInstruments(
              Array.isArray(data.instruments) ? data.instruments : [],
              Array.isArray(data.quotes) ? data.quotes : [],
            );
          }
        }
      } catch {
        // Ignore transient network errors during live search
      } finally {
        if (!cancelled) setIsSearchingRemote(false);
      }
    }, 250);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchFocused, searchQuery, searchCategory, onMergeDiscoveredInstruments]);

  function persistCurrentGroups(nextGroups: WatchlistGroup[]) {
    setSavedGroupsByWl((prev) => {
      const updated = { ...prev, [activeWatchlistId]: nextGroups };
      saveGroups(updated);
      return updated;
    });
  }

  function handleCreateGroup(e: FormEvent) {
    e.preventDefault();
    const trimmed = newGroupName.trim();
    if (!trimmed) return;
    const newGroup: WatchlistGroup = {
      id: `grp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      tokens: [],
      isCustom: true,
    };
    const currentNormalized = groups.map((g) => ({ ...g }));
    persistCurrentGroups([newGroup, ...currentNormalized]);
    setTargetGroupIdForAdd(newGroup.id);
    setNewGroupName('');
    setCreatingGroup(false);
  }

  function handleDeleteGroup(groupId: string) {
    if (groups.length <= 1) return;
    const target = groups.find((g) => g.id === groupId);
    const remaining = groups.filter((g) => g.id !== groupId);
    if (target && target.tokens.length > 0 && remaining.length > 0) {
      remaining[0] = {
        ...remaining[0],
        tokens: [...remaining[0].tokens, ...target.tokens],
      };
    }
    persistCurrentGroups(remaining);
    if (targetGroupIdForAdd === groupId) setTargetGroupIdForAdd(null);
    if (maximizedGroupId === groupId) setMaximizedGroupId(null);
    if (openGroupMenuId === groupId) setOpenGroupMenuId(null);
  }

  function handleStartEditGroup(group: WatchlistGroup) {
    setEditingGroupId(group.id);
    setEditingGroupName(group.name);
    setOpenGroupMenuId(null);
  }

  function handleSaveGroupRename(e: FormEvent, groupId: string) {
    e.preventDefault();
    const trimmed = editingGroupName.trim();
    if (!trimmed) {
      setEditingGroupId(null);
      return;
    }
    const nextGroups = groups.map((g) =>
      g.id === groupId ? { ...g, name: trimmed } : { ...g },
    );
    persistCurrentGroups(nextGroups);
    setEditingGroupId(null);
    setEditingGroupName('');
  }

  function handleToggleMaximizeGroup(groupId: string) {
    setMaximizedGroupId((prev) => {
      const next = prev === groupId ? null : groupId;
      if (next) {
        setCollapsedGroups((c) => ({ ...c, [groupId]: false }));
      }
      return next;
    });
    setOpenGroupMenuId(null);
  }

  function handleMoveTokenToGroup(token: number, destGroupId: string) {
    const nextGroups = groups.map((g) => {
      const without = g.tokens.filter((t) => t !== token);
      if (g.id === destGroupId) {
        return { ...g, tokens: [...without, token] };
      }
      return { ...g, tokens: without };
    });
    persistCurrentGroups(nextGroups);
    setMovingToken(null);
  }

  function handleAddSymbol(token: number) {
    const destId = targetGroupIdForAdd ?? groups[0]?.id;
    if (destId) {
      const nextGroups = groups.map((g) => {
        const without = g.tokens.filter((t) => t !== token);
        if (g.id === destId) return { ...g, tokens: [...without, token] };
        return { ...g, tokens: without };
      });
      persistCurrentGroups(nextGroups);
    }
    if (!activeTokens.includes(token)) {
      onUpdateWatchlist(activeWatchlistId, [...activeTokens, token]);
    }
    setSearchQuery('');
    setSearchCategory('all');
    setSearchFocused(false);
  }

  function handleRemoveSymbol(token: number) {
    const nextGroups = groups.map((g) => ({
      ...g,
      tokens: g.tokens.filter((t) => t !== token),
    }));
    if (savedGroupsByWl[activeWatchlistId]) {
      persistCurrentGroups(nextGroups);
    }
    onUpdateWatchlist(
      activeWatchlistId,
      activeTokens.filter((t) => t !== token),
    );
    if (expandedDepthToken === token) setExpandedDepthToken(null);
  }

  function toggleGroupCollapse(groupId: string) {
    setCollapsedGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  }

  return (
    <aside
      data-testid="marketwatch-rail"
      aria-label="Marketwatch"
      className="w-full h-full bg-[var(--color-bg-default)] border-b lg:border-b-0 lg:border-r border-[var(--color-border-default)] flex flex-col text-[13px]"
    >
      {/* Top Bordered Search Box (.marketwatch-top / .omnisearch) */}
      <div ref={searchContainerRef} className="relative px-[10px] pt-[15px] pb-0">
        <div className="watchlist-search-field flex items-center h-[38px] bg-[var(--color-bg-default)] border border-[var(--color-border-default)] rounded-[3px] focus-within:border-[var(--color-border-6)]">
          <div className="watchlist-search-icon pl-3 pr-1.5 h-full flex items-center justify-center text-[#9B9B9B] shrink-0">
            <Search className="w-3.5 h-3.5" />
          </div>

          <input
            ref={searchInputRef}
            type="text"
            aria-label="Search instruments to add to watchlist"
            value={searchQuery}
            onFocus={() => setSearchFocused(true)}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setSearchFocused(true);
            }}
            placeholder="Search eg: infy bse, nifty fut, index fund, et"
            className="watchlist-search-input flex-1 min-w-0 pr-2 text-[12px] bg-transparent focus:outline-none text-[#444444] dark:text-[#E0E0E0] placeholder:text-[#9B9B9B]"
          />

          {searchQuery ? (
            <button
              type="button"
              onClick={() => {
                setSearchQuery('');
                setSearchCategory('all');
              }}
              aria-label="Clear search"
              className="mr-1.5 text-[#9B9B9B] hover:text-[#444444] dark:hover:text-[#E0E0E0] p-1 cursor-pointer shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          ) : (
            <kbd className="mr-2 px-2 py-0.5 text-[10.5px] font-sans text-[#9B9B9B] dark:text-[#A0A0A0] bg-[#F7F7F7] dark:bg-[#252525] border border-[#EAEAEA] dark:border-[#343434] rounded-[3px] shrink-0 select-none">
              Ctrl + K
            </kbd>
          )}

          <div ref={settingsRef} className="relative h-full shrink-0">
            <button
              type="button"
              onClick={() => setSettingsOpen((prev) => !prev)}
              aria-label="Watchlist sort and display settings"
              aria-expanded={settingsOpen}
              title="Watchlist settings"
              className={`watchlist-filter-btn w-9 h-full flex items-center justify-center border-l border-[#F0F0F0] dark:border-[#2A2A2A] transition-colors cursor-pointer ${
                settingsOpen
                  ? 'text-[#FF5722] bg-[#FFF5F2] dark:bg-[#261D1A]'
                  : 'text-[#9B9B9B] hover:text-[#444444] dark:hover:text-[#E0E0E0]'
              }`}
            >
              <SlidersVertical className="w-3.5 h-3.5" />
            </button>

            {settingsOpen && (
              <div className="absolute right-0 top-full mt-1.5 w-52 bg-white dark:bg-[#1E1E1E] border border-[#E5E5E5] dark:border-[#333333] rounded shadow-lg z-40 p-3 space-y-3 text-xs">
                <div>
                  <div className="text-[11px] font-medium text-[#9B9B9B] uppercase tracking-wider mb-1.5">
                    Sort instruments
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {(
                      [
                        { id: 'default', label: 'Default' },
                        { id: 'az', label: 'A – Z' },
                        { id: 'change', label: '% Change' },
                        { id: 'ltp', label: 'LTP' },
                      ] as { id: SortMode; label: string }[]
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setSortMode(opt.id)}
                        className={`px-2 py-1 text-[11px] rounded border transition-colors cursor-pointer ${
                          sortMode === opt.id
                            ? 'border-[#FF5722] bg-[#FF5722]/10 text-[#FF5722] font-medium'
                            : 'border-[#E5E5E5] dark:border-[#333333] text-[#666666] dark:text-[#A0A0A0] hover:border-[#FF5722] hover:text-[#FF5722]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <label className="flex items-center justify-between pt-2 border-t border-[#EEEEEE] dark:border-[#2A2A2A] cursor-pointer">
                  <span className="text-[11.5px] text-[#444444] dark:text-[#D4D4D4]">
                    Show technical rating
                  </span>
                  <input
                    type="checkbox"
                    checked={showTechnicalsTag}
                    onChange={(e) => setShowTechnicalsTag(e.target.checked)}
                    className="accent-[#FF5722]"
                  />
                </label>
              </div>
            )}
          </div>
        </div>

        {/* Autocomplete Dropdown with F&O Category Tabs */}
        {searchFocused && searchQuery.trim().length > 0 && (
          <div className="absolute left-3 right-3 top-[46px] z-30 bg-white dark:bg-[#181818] border border-[#E0E0E0] dark:border-[#333333] rounded-[3px] shadow-lg overflow-hidden">
            {/* Segment Filter Strip */}
            <div
              role="tablist"
              aria-label="Search instrument category"
              className="flex items-center gap-1 px-2 py-1.5 bg-[#FAFAFA] dark:bg-[#141414] border-b border-[#EEEEEE] dark:border-[#282828] text-[11px]"
            >
              {(
                [
                  { id: 'all', label: 'All' },
                  { id: 'eq', label: 'Equity' },
                  { id: 'fut', label: 'Futures' },
                  { id: 'opt', label: 'Options' },
                ] as { id: SearchCategoryFilter; label: string }[]
              ).map((cat) => {
                const active = searchCategory === cat.id;
                return (
                  <button
                    key={cat.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setSearchCategory(cat.id)}
                    className={`px-2 py-0.5 rounded-[2px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#FF5722]/12 text-[#FF5722] font-medium'
                        : 'text-[#666666] dark:text-[#A0A0A0] hover:text-[#FF5722] dark:hover:text-[#FF5722]'
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
              <span className="ml-auto flex items-center gap-1.5 text-[10px] text-[#9B9B9B] tabular-nums pr-1">
                {isSearchingRemote && (
                  <span className="inline-flex items-center gap-1 text-[#4184F3]">
                    <Loader2 className="w-2.5 h-2.5 animate-spin" />
                    <span>NSE/BSE</span>
                  </span>
                )}
                <span>{searchResults.length} shown</span>
              </span>
            </div>

            <div className="max-h-80 overflow-y-auto divide-y divide-[#EEEEEE] dark:divide-[#282828]">
              {searchResults.length === 0 ? (
                <div className="px-3 py-4 text-xs text-center text-[#9B9B9B]">
                  {isSearchingRemote
                    ? `Searching NSE & BSE for “${searchQuery}”...`
                    : `No instruments matched “${searchQuery}”`}
                </div>
              ) : (
                searchResults.map((inst) => {
                  const alreadyAdded = activeTokens.includes(inst.token);
                  const q = quotes[inst.token];
                  const isFno = inst.exchange === 'NFO' || inst.exchange === 'BFO';
                  const typeBadgeClass =
                    inst.instrumentType === 'CE'
                      ? 'bg-[#EBF7EC] text-[#4CAF50] dark:bg-[#193320] dark:text-[#4ADE80]'
                      : inst.instrumentType === 'PE'
                        ? 'bg-[#FDECEC] text-[#DF514C] dark:bg-[#351B1B] dark:text-[#F87171]'
                        : inst.instrumentType === 'FUT'
                          ? 'bg-[#EFF6FF] text-[#4184F3] dark:bg-[#1D2B3D] dark:text-[#60A5FA]'
                          : 'bg-[#F3F4F6] text-[#9B9B9B] dark:bg-[#262626] dark:text-[#A0A0A0]';
                  return (
                    <div
                      key={inst.token}
                      className="flex items-center justify-between gap-2 px-3 py-2 hover:bg-[#F5F7FA] dark:hover:bg-[#212121]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectSymbolForTechnicals(inst.token);
                          setSearchFocused(false);
                        }}
                        className="text-left min-w-0 flex-1 cursor-pointer"
                      >
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="text-xs font-medium text-[#444444] dark:text-[#E0E0E0] truncate">
                            {inst.symbol}
                          </span>
                          <span
                            className={`text-[9px] px-1 py-0.2 rounded-[2px] uppercase shrink-0 font-medium ${typeBadgeClass}`}
                          >
                            {inst.exchange === 'INDICES' ? 'INDEX' : inst.exchange}
                          </span>
                        </div>
                        <div className="text-[11px] text-[#9B9B9B] truncate">
                          {isFno
                            ? `${inst.name} · Lot ${inst.lotSize}`
                            : inst.name}
                        </div>
                      </button>

                      <div className="flex items-center gap-1.5 shrink-0">
                        {q && (
                          <span className="text-xs tabular-nums text-[#666666] dark:text-[#A0A0A0] mr-1">
                            {formatPrice(q.ltp)}
                          </span>
                        )}
                        {!inst.isIndex && (
                          <>
                            <button
                              type="button"
                              onClick={() => onOpenOrderModal(inst.token, 'BUY')}
                              aria-label={`Buy ${inst.symbol}`}
                              className="px-2 py-0.5 text-[11px] font-semibold bg-[#4184F3] text-white rounded hover:bg-[#3367D6] cursor-pointer"
                            >
                              B
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenOrderModal(inst.token, 'SELL')}
                              aria-label={`Sell ${inst.symbol}`}
                              className="px-2 py-0.5 text-[11px] font-semibold bg-[#FF5722] text-white rounded hover:bg-[#E64A19] cursor-pointer"
                            >
                              S
                            </button>
                          </>
                        )}
                        {alreadyAdded ? (
                          <button
                            type="button"
                            onClick={() => handleRemoveSymbol(inst.token)}
                            aria-label={`Remove ${inst.symbol} from watchlist`}
                            className="p-1 text-[#DF514C] hover:bg-[#DF514C]/10 rounded cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleAddSymbol(inst.token)}
                            aria-label={`Add ${inst.symbol} to watchlist`}
                            className="p-1 text-[#4CAF50] hover:bg-[#4CAF50]/10 rounded cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>

      {/* Watchlist Count & "+ New group" Bar (.watch-info-wrapper-top) */}
      <div className="watchlist-group-heading px-[10px] py-[8px] flex items-center justify-between text-[11px] font-normal">
        <span className="text-[var(--color-text-1)] tabular-nums">
          {activeWatchlistId} ({activeTokens.length} / 250)
        </span>
        <button
          type="button"
          data-left-active={activeLeftTextId === 'new-group' ? 'true' : undefined}
          onClick={() => {
            setActiveLeftTextId('new-group');
            setCreatingGroup((prev) => !prev);
          }}
          className="text-[var(--color-text-4)] hover:text-[#FF5722] active:text-[#FF5722] font-normal transition-colors cursor-pointer"
        >
          + New group
        </button>
      </div>

      {/* Inline "+ New group" Creator */}
      {creatingGroup && (
        <form
          onSubmit={handleCreateGroup}
          className="mx-3 mb-2 p-2.5 bg-white dark:bg-[#1A1A1A] border border-[#E5E5E5] dark:border-[#303030] rounded-[4px] flex items-center gap-2 shadow-xs"
        >
          <input
            type="text"
            autoFocus
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="Group name (e.g. Nifty, IT)"
            aria-label="New group name"
            maxLength={24}
            className="flex-1 min-w-0 px-2 py-1 text-xs bg-[#FAFAFA] dark:bg-[#121212] border border-[#E0E0E0] dark:border-[#333333] rounded focus:outline-none focus:border-[#4184F3] text-[#444444] dark:text-[#E0E0E0]"
          />
          <button
            type="submit"
            disabled={!newGroupName.trim()}
            className="px-2.5 py-1 text-[11px] font-medium bg-[#4184F3] hover:bg-[#3367D6] disabled:opacity-50 text-white rounded cursor-pointer"
          >
            Create
          </button>
          <button
            type="button"
            onClick={() => {
              setCreatingGroup(false);
              setNewGroupName('');
            }}
            aria-label="Cancel new group"
            className="p-1 text-[#9B9B9B] hover:text-[#444444] dark:hover:text-[#E0E0E0] cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      )}

      {/* Grouped Watchlist Boxes (.marketwatch-content / .items-wrapper) */}
      <div className="watchlist-scroll-content flex-1 overflow-y-auto px-[10px] pb-[10px] space-y-[10px]">
        {(maximizedGroupId && groups.some((g) => g.id === maximizedGroupId)
          ? groups.filter((g) => g.id === maximizedGroupId)
          : groups
        ).map((group) => {
          const isCollapsed = maximizedGroupId === group.id ? false : !!collapsedGroups[group.id];
          const isMaximized = maximizedGroupId === group.id;
          const isEditing = editingGroupId === group.id;
          const isMenuOpen = openGroupMenuId === group.id;

          return (
            <section
              key={group.id}
              aria-label={`${group.name} group`}
              className={`watchlist-group border border-[var(--color-border-default)] hover:border-[var(--color-border-3)] hover:shadow-[0_10px_10px_-10px_#2123261a] rounded-[3px] bg-[var(--color-bg-default)] transition-colors ${
                isMaximized ? 'min-h-full flex flex-col' : ''
              }`}
            >
              {/* Neutral Kite Group Header (.group) */}
              <div className="watchlist-group-header group/hdr relative flex items-center justify-between gap-2 px-[10px] py-[6px] bg-[rgba(var(--color-bg-2--rgb),0.03)] hover:bg-[var(--color-bg-1)] border-b border-[var(--color-border-1)] rounded-t-[3px] text-[11px]">
                {isEditing ? (
                  <form
                    onSubmit={(e) => handleSaveGroupRename(e, group.id)}
                    className="flex items-center gap-1 flex-1 min-w-0"
                  >
                    <input
                      type="text"
                      value={editingGroupName}
                      onChange={(e) => setEditingGroupName(e.target.value)}
                      aria-label={`Rename ${group.name} group`}
                      maxLength={28}
                      autoFocus
                      className="flex-1 min-w-0 px-1.5 py-0.5 text-[12px] bg-[var(--color-bg-default)] border border-[#FF5722] rounded-[2px] text-[var(--color-text-default)] focus:outline-none"
                    />
                    <button
                      type="submit"
                      aria-label="Save group name"
                      title="Save"
                      className="p-0.5 text-[#4CAF50] hover:text-[#FF5722] cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingGroupId(null);
                        setEditingGroupName('');
                      }}
                      aria-label="Cancel rename"
                      title="Cancel"
                      className="p-0.5 text-[#9B9B9B] hover:text-[#FF5722] cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <button
                    type="button"
                    data-left-active={activeLeftTextId === `group-${group.id}` ? 'true' : undefined}
                    onClick={() => {
                      setActiveLeftTextId(`group-${group.id}`);
                      toggleGroupCollapse(group.id);
                    }}
                    aria-expanded={!isCollapsed}
                    className="flex items-center gap-1.5 text-left min-w-0 cursor-pointer leading-[1.4]"
                  >
                    <span className="text-[11.5px] font-semibold text-[var(--color-text-default)] truncate">
                      {group.name}
                    </span>
                    <span className="text-[11.5px] font-normal text-[var(--color-text-1)] tabular-nums shrink-0">
                      ({group.tokens.length})
                    </span>
                  </button>
                )}

                {!isEditing && (
                  <div
                    data-testid="mw-group-actions"
                    className="watchlist-group-actions flex items-center gap-3 shrink-0"
                  >
                    <button
                      type="button"
                      onClick={() => toggleGroupCollapse(group.id)}
                      title={isCollapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
                      aria-label={isCollapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
                      className="p-0.5 text-[#9B9B9B] dark:text-[#9A9A9A] hover:text-[#FF5722] transition-colors cursor-pointer"
                    >
                      <KiteGroupChevronIcon collapsed={isCollapsed} />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleToggleMaximizeGroup(group.id)}
                      title={isMaximized ? `Restore all groups` : `Maximize ${group.name} group`}
                      aria-label={isMaximized ? `Restore all groups` : `Maximize ${group.name} group`}
                      className={`p-0.5 transition-colors cursor-pointer ${
                        isMaximized
                          ? 'text-[#FF5722]'
                          : 'text-[#9B9B9B] dark:text-[#9A9A9A] hover:text-[#FF5722]'
                      }`}
                    >
                      <KiteGroupMaximizeIcon maximized={isMaximized} />
                    </button>

                    <button
                      type="button"
                      onClick={() => handleStartEditGroup(group)}
                      title={`Edit ${group.name} group`}
                      aria-label={`Edit ${group.name} group`}
                      className="p-0.5 text-[#9B9B9B] dark:text-[#9A9A9A] hover:text-[#FF5722] transition-colors cursor-pointer"
                    >
                      <KiteGroupEditIcon />
                    </button>

                    <div data-mw-group-menu className="relative">
                      <button
                        type="button"
                        onClick={() =>
                          setOpenGroupMenuId((prev) => (prev === group.id ? null : group.id))
                        }
                        title={`More options for ${group.name}`}
                        aria-label={`More options for ${group.name}`}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        className={`p-0.5 transition-colors cursor-pointer ${
                          isMenuOpen
                            ? 'text-[#FF5722]'
                            : 'text-[#9B9B9B] dark:text-[#9A9A9A] hover:text-[#FF5722]'
                        }`}
                      >
                        <KiteGroupMoreIcon />
                      </button>

                      {isMenuOpen && (
                        <div
                          role="menu"
                          aria-label={`${group.name} group menu`}
                          className="absolute right-0 top-full mt-1 w-44 bg-white dark:bg-[#1E1E1E] border border-[#E5E5E5] dark:border-[#333333] rounded-[4px] shadow-lg py-1 z-40 text-[12px]"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setTargetGroupIdForAdd(group.id);
                              setOpenGroupMenuId(null);
                              searchInputRef.current?.focus();
                              setSearchFocused(true);
                            }}
                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#444444] dark:text-[#D4D4D4] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] hover:text-[#FF5722] cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5 shrink-0" />
                            <span>Add symbol</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setCreatingGroup(true);
                              setOpenGroupMenuId(null);
                            }}
                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#444444] dark:text-[#D4D4D4] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] hover:text-[#FF5722] cursor-pointer"
                          >
                            <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                            <span>Add new group</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => handleStartEditGroup(group)}
                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#444444] dark:text-[#D4D4D4] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] hover:text-[#FF5722] cursor-pointer"
                          >
                            <KiteGroupEditIcon className="w-3.5 h-3.5 shrink-0" />
                            <span>Edit group</span>
                          </button>

                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => handleToggleMaximizeGroup(group.id)}
                            className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#444444] dark:text-[#D4D4D4] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] hover:text-[#FF5722] cursor-pointer"
                          >
                            <KiteGroupMaximizeIcon maximized={isMaximized} className="w-3.5 h-3.5 shrink-0" />
                            <span>{isMaximized ? 'Restore groups' : 'Maximize group'}</span>
                          </button>

                          {groups.length > 1 && (
                            <div className="my-1 border-t border-[#EEEEEE] dark:border-[#2C2C2C] pt-1">
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => handleDeleteGroup(group.id)}
                                className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#DF514C] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2C1A1A] cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Delete group</span>
                              </button>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Instrument Rows inside Box (.item-wrapper / .item) */}
              {!isCollapsed && (
                <div className="divide-y divide-[var(--color-border-10)]">
                  {group.tokens.length === 0 ? (
                    <div className="px-[10px] py-4 text-center text-[11.5px] text-[var(--color-text-1)]">
                      No instruments in {group.name}.{' '}
                      <button
                        type="button"
                        onClick={() => {
                          setTargetGroupIdForAdd(group.id);
                          searchInputRef.current?.focus();
                          setSearchFocused(true);
                        }}
                        className="text-[var(--color-text-4)] hover:underline cursor-pointer"
                      >
                        Search to add
                      </button>
                    </div>
                  ) : (
                    group.tokens.map((token) => {
                      const inst = instrumentMap.get(token);
                      const q = quotes[token];
                      if (!inst || !q) return null;

                      const isSelected = selectedToken === token;
                      const isDepthOpen = expandedDepthToken === token;
                      const signal = signals[token] ?? 'Neutral';
                      const changeColor = getChangeColorClass(q.change);
                      const holdingQty = holdingQtyByToken.get(token) ?? 0;
                      const exchangeLabel =
                        inst.exchange === 'INDICES'
                          ? 'INDEX'
                          : inst.exchange === 'NSE'
                            ? ''
                            : inst.exchange;
                      const absChangeText = q.change.toFixed(2);
                      const pctText = `${q.changePercent.toFixed(2)}%`;

                      return (
                        <div
                          key={token}
                          data-row-active={activeLeftTextId === `symbol-${token}` ? 'true' : undefined}
                          className={`watchlist-row group relative transition-colors ${
                            isSelected
                              ? 'bg-[var(--color-bg-1)]'
                              : 'hover:bg-[var(--color-bg-1)]'
                          }`}
                        >
                          <div
                            data-testid="mw-row"
                            className="relative px-[10px] py-[10px] flex items-center justify-between gap-2 overflow-hidden"
                          >
                            {/* Left: Symbol (+ Exchange badge only for non-NSE) */}
                            <button
                              type="button"
                              data-testid="mw-row-symbol"
                              onClick={() => {
                                setActiveLeftTextId(`symbol-${token}`);
                                onSelectSymbolForTechnicals(token);
                              }}
                              className="text-left min-w-0 flex-1 overflow-hidden cursor-pointer"
                            >
                              <div className="flex items-baseline gap-1.5 min-w-0">
                                <span
                                  className={`watchlist-symbol block text-[13px] font-normal truncate ${
                                    q.change < 0
                                      ? 'text-[var(--color-text-10)]'
                                      : q.change > 0
                                        ? 'text-[var(--color-text-8)]'
                                        : 'text-[var(--color-text-default)]'
                                  }`}
                                >
                                  {inst.symbol}
                                </span>
                                {exchangeLabel && (
                                  <span className="text-[9.5px] font-normal text-[var(--color-text-1)] uppercase tracking-wide shrink-0">
                                    {exchangeLabel}
                                  </span>
                                )}
                              </div>
                              {showTechnicalsTag && (
                                <div className="text-[10.5px] mt-0.5 flex items-center gap-1 text-[var(--color-text-1)] truncate">
                                  <span>{inst.sector}</span>
                                  <span>·</span>
                                  <span className={`font-medium ${getSignalTextClass(signal)}`}>
                                    {signal}
                                  </span>
                                </div>
                              )}
                            </button>

                            {/* Right: Kite Holding Qty + Briefcase + Change + % + Chevron + LTP */}
                            <div
                              data-testid="mw-row-price"
                              className="flex items-center shrink-0 text-[13px] tabular-nums group-hover:opacity-0 transition-opacity"
                            >
                              {holdingQty > 0 && (
                                <span
                                  title={`Holding: ${holdingQty} qty`}
                                  className="inline-flex items-center gap-1 mr-[10px] text-[13px] leading-[18px] font-normal text-[var(--color-text-1)]"
                                >
                                  <span>{holdingQty}</span>
                                  <Briefcase className="w-3 h-3 stroke-[1.6]" />
                                </span>
                              )}
                              <span className="text-[13px] font-normal text-[var(--color-text-default)] opacity-65 pr-[2px] hidden sm:inline">
                                {absChangeText}
                              </span>
                              <span className="min-w-[52px] ml-[5px] text-right text-[13px] font-normal text-[rgba(var(--color-text-default--rgb),0.85)]">
                                {q.changePercent.toFixed(2)}
                                <span className="watchlist-pct-sign">%</span>
                              </span>
                              <span className={`watchlist-ltp flex items-center gap-[5px] pl-[5px] text-[13px] font-normal min-w-[65px] justify-end ${changeColor}`}>
                                {q.change >= 0 ? (
                                  <ChevronUp className="change-arrow w-3 h-3 stroke-[1.75] shrink-0" />
                                ) : (
                                  <ChevronDown className="change-arrow w-3 h-3 stroke-[1.75] shrink-0" />
                                )}
                                <span>{q.ltp.toFixed(2)}</span>
                              </span>
                            </div>

                            {/* Kite Floating Hover / Focus Actions */}
                            <div className="mw-actions hidden group-hover:flex group-focus-within:flex items-center absolute right-2.5 top-1/2 -translate-y-1/2 bg-[#FAFAFA]/95 dark:bg-[#1E1E1E]/95 pl-2">
                              {!inst.isIndex && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => onOpenOrderModal(token, 'BUY')}
                                    aria-label={`Buy ${inst.symbol}`}
                                    title="Buy (B)"
                                    className="mw-action mw-action-buy bg-[#4184F3] hover:bg-[#3367D6] text-white flex items-center justify-center cursor-pointer"
                                  >
                                    B
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => onOpenOrderModal(token, 'SELL')}
                                    aria-label={`Sell ${inst.symbol}`}
                                    title="Sell (S)"
                                    className="mw-action mw-action-sell bg-[#FF5722] hover:bg-[#E64A19] text-white flex items-center justify-center cursor-pointer"
                                  >
                                    S
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedDepthToken(isDepthOpen ? null : token)
                                }
                                aria-label={`Market depth for ${inst.symbol}`}
                                aria-expanded={isDepthOpen}
                                title="Market Depth (D)"
                                className={`mw-action mw-action-outline flex items-center justify-center cursor-pointer ${
                                  isDepthOpen ? 'is-active' : ''
                                }`}
                              >
                                <AlignCenter />
                              </button>
                              <button
                                type="button"
                                onClick={() => onSelectSymbolForTechnicals(token)}
                                aria-label={`Chart for ${inst.symbol}`}
                                title="Chart (C)"
                                className="mw-action mw-action-outline flex items-center justify-center cursor-pointer"
                              >
                                <TrendingUp />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleRemoveSymbol(token)}
                                aria-label={`Remove ${inst.symbol} from watchlist`}
                                title="Delete (del)"
                                className="mw-action mw-action-outline mw-action-delete flex items-center justify-center cursor-pointer"
                              >
                                <Trash />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setMovingToken(movingToken === token ? null : token)
                                }
                                aria-label={`More options for ${inst.symbol}: move to another group`}
                                aria-expanded={movingToken === token}
                                title="More options (move to group)"
                                className="mw-action mw-action-outline flex items-center justify-center cursor-pointer"
                              >
                                <Ellipsis />
                              </button>
                            </div>
                          </div>

                          {/* Inline Move-to-Group Picker */}
                          {movingToken === token && (
                            <div className="px-3.5 py-2 bg-[#FAF7F2] dark:bg-[#1E1C19] border-t border-[#EFEFEF] dark:border-[#2B2B2B] flex flex-wrap items-center gap-1.5 text-[11px]">
                              <span className="text-[#9B9B9B]">Move to:</span>
                              {groups.length < 2 && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMovingToken(null);
                                    setCreatingGroup(true);
                                  }}
                                  className="px-2 py-0.5 bg-white dark:bg-[#262626] border border-[#E0E0E0] dark:border-[#363636] rounded text-[#4184F3] hover:border-[#4184F3] cursor-pointer"
                                >
                                  + New group
                                </button>
                              )}
                              {groups
                                .filter((g) => g.id !== group.id)
                                .map((dest) => (
                                  <button
                                    key={dest.id}
                                    type="button"
                                    onClick={() => handleMoveTokenToGroup(token, dest.id)}
                                    className="px-2 py-0.5 bg-white dark:bg-[#262626] border border-[#E0E0E0] dark:border-[#363636] rounded text-[#4184F3] hover:border-[#4184F3] cursor-pointer"
                                  >
                                    {dest.name}
                                  </button>
                                ))}
                              <button
                                type="button"
                                onClick={() => setMovingToken(null)}
                                className="ml-auto text-[#9B9B9B] hover:text-[#444444] cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          )}

                          {/* Expandable Inline Level-2 Market Depth */}
                          {isDepthOpen && q.depth.buy.length > 0 && (
                            <div className="px-3.5 pb-3 pt-1.5 bg-[#FAFAFA] dark:bg-[#121212] border-t border-[#EEEEEE] dark:border-[#282828] text-[11px]">
                              <div className="grid grid-cols-2 gap-3 tabular-nums">
                                <div>
                                  <div className="grid grid-cols-3 text-[#9B9B9B] pb-1 border-b border-[#EEEEEE] dark:border-[#282828]">
                                    <span>BID</span>
                                    <span className="text-right">ORDERS</span>
                                    <span className="text-right">QTY</span>
                                  </div>
                                  {q.depth.buy.map((lvl, idx) => (
                                    <div
                                      key={idx}
                                      className="grid grid-cols-3 py-0.5 text-[#4184F3]"
                                    >
                                      <span>{formatPrice(lvl.price)}</span>
                                      <span className="text-right">{lvl.orders}</span>
                                      <span className="text-right">{lvl.quantity}</span>
                                    </div>
                                  ))}
                                </div>

                                <div>
                                  <div className="grid grid-cols-3 text-[#9B9B9B] pb-1 border-b border-[#EEEEEE] dark:border-[#282828]">
                                    <span>OFFER</span>
                                    <span className="text-right">ORDERS</span>
                                    <span className="text-right">QTY</span>
                                  </div>
                                  {q.depth.sell.map((lvl, idx) => (
                                    <div
                                      key={idx}
                                      className="grid grid-cols-3 py-0.5 text-[#DF514C] dark:text-[#F87171]"
                                    >
                                      <span>{formatPrice(lvl.price)}</span>
                                      <span className="text-right">{lvl.orders}</span>
                                      <span className="text-right">{lvl.quantity}</span>
                                    </div>
                                  ))}
                                </div>
                              </div>

                              <div className="grid grid-cols-4 gap-2 mt-2 pt-2 border-t border-[#EEEEEE] dark:border-[#282828] text-[10px] tabular-nums text-[#666666] dark:text-[#A0A0A0]">
                                <div>
                                  <span className="text-[#9B9B9B] block">OPEN</span>
                                  <span>{formatPrice(q.open)}</span>
                                </div>
                                <div>
                                  <span className="text-[#9B9B9B] block">HIGH</span>
                                  <span>{formatPrice(q.high)}</span>
                                </div>
                                <div>
                                  <span className="text-[#9B9B9B] block">LOW</span>
                                  <span>{formatPrice(q.low)}</span>
                                </div>
                                <div>
                                  <span className="text-[#9B9B9B] block">PREV. CLOSE</span>
                                  <span>{formatPrice(q.close)}</span>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })
                  )}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Bottom Watchlist Tabs 1..7 + Manage Layers Icon (.marketwatch-bottom) */}
      <div
        role="tablist"
        aria-label="Watchlist groups"
        className="watchlist-footer border-t border-[var(--color-border-default)] bg-[var(--color-bg-default)] flex items-center justify-between shrink-0"
      >
        <div className="flex flex-1 items-center">
          {['1', '2', '3', '4', '5', '6', '7'].map((id) => {
            const active = activeWatchlistId === id;
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={active}
                aria-label={`Watchlist ${id}`}
                onClick={() => {
                  onSelectWatchlist(id);
                  setTargetGroupIdForAdd(null);
                  setCreatingGroup(false);
                  setMaximizedGroupId(null);
                  setEditingGroupId(null);
                  setOpenGroupMenuId(null);
                }}
                className={`flex-1 max-w-[46px] pt-[7px] pb-[10px] text-[12px] text-center tabular-nums transition-colors cursor-pointer border-t-[3px] ${
                  active
                    ? 'border-[#FF5722] text-[#FF5722] font-bold'
                    : 'border-transparent hover:border-[var(--color-border-default)] text-[var(--color-text-1)] hover:text-[#FF5722] font-normal'
                }`}
              >
                {id}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={() => setCreatingGroup((prev) => !prev)}
          aria-label="Manage watchlist groups"
          title="New watchlist group"
          className="manage-watchlists px-[20px] py-[10px] flex items-center justify-center text-[var(--color-text-1)] hover:text-[#FF5722] transition-colors cursor-pointer"
        >
          <span className="icon-wrapper">
            <Layers className="w-3.5 h-3.5" />
            <Plus className="manage-plus" aria-hidden="true" />
          </span>
        </button>
      </div>
    </aside>
  );
}

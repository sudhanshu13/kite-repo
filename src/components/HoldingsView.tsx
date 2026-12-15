import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import {
  Activity,
  ChevronDown,
  Download,
  Pencil,
  Plus,
  Search,
  Trash2,
  TrendingDown,
  Users,
  X,
} from 'lucide-react';
import { computeHoldingMetrics, computeHoldingsTotals } from '../../shared/portfolioMath.ts';
import type { Holding, MarketQuote, OrderSide } from '../../shared/types.ts';
import { formatPrice, getWorkspaceChangeColorClass } from '../utils/format.ts';
import { usePageTitle } from '../utils/usePageTitle.ts';

function DonutChartIcon({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  // Generic two-segment donut chart: 80% navy (left), 20% sky blue (right), with small gaps
  const seg = (start: number, len: number, color: string) => (
    <circle
      cx="8"
      cy="8"
      r="5.5"
      fill="none"
      stroke={color}
      pathLength={100}
      strokeDasharray={`${len} ${100 - len}`}
      strokeDashoffset={-start}
    />
  );
  return (
    <svg viewBox="0 0 16 16" className={`ui-icon donut-chart-icon ${className}`} aria-hidden="true">
      <g transform="rotate(-90 8 8)">
        {seg(37, 76, '#1f3a8a')}
        {seg(17, 16, '#38bdf8')}
      </g>
    </svg>
  );
}

type HoldingTab = 'all' | 'equity' | 'mutual_funds';
type BarMode = 'current' | 'invested' | 'pnl';
type EquitySubFilter = 'All equity' | 'Gainers' | 'Losers' | 'T1 holdings';

interface MutualFundHolding {
  id: string;
  symbol: string;
  amc: string;
  units: number;
  avgNav: number;
  ltpNav: number;
  dayChangePct: number;
}

const INITIAL_MUTUAL_FUNDS: MutualFundHolding[] = [
  {
    id: 'mf-ppfcf',
    symbol: 'PARAG PARIKH FLEXI CAP FUND',
    amc: 'Direct Plan · Growth',
    units: 420.5,
    avgNav: 74.85,
    ltpNav: 83.42,
    dayChangePct: 0.64,
  },
  {
    id: 'mf-utin50',
    symbol: 'UTI NIFTY 50 INDEX FUND',
    amc: 'Direct Plan · Growth',
    units: 185.25,
    avgNav: 148.2,
    ltpNav: 162.75,
    dayChangePct: 1.08,
  },
  {
    id: 'mf-hdfcmid',
    symbol: 'HDFC MID-CAP OPPORTUNITIES FUND',
    amc: 'Direct Plan · Growth',
    units: 130.0,
    avgNav: 169.4,
    ltpNav: 186.9,
    dayChangePct: -0.22,
  },
];

const BAR_COLORS = [
  '#436BFF',
  '#00A8FF',
  '#4CAF50',
  '#7E57C2',
  '#FF9800',
  '#FF5722',
  '#26A69A',
];

interface UnifiedHoldingRow {
  key: string;
  type: 'equity' | 'mutual_funds';
  symbol: string;
  subtitle?: string;
  t1Quantity?: number;
  token?: number;
  quantity: number;
  averagePrice: number;
  investedValue: number;
  ltp: number;
  prevValue: number;
  currentValue: number;
  pnl: number;
  pnlPercent: number;
  dayPnl: number;
  dayChangePercent: number;
}

type SortKey =
  | 'symbol'
  | 'quantity'
  | 'averagePrice'
  | 'ltp'
  | 'investedValue'
  | 'currentValue'
  | 'pnl'
  | 'pnlPercent'
  | 'dayChangePercent';

interface HoldingsViewProps {
  holdings: Holding[];
  quotes: Record<number, MarketQuote>;
  onOpenOrderModal: (token: number, side: OrderSide) => void;
  onSelectSymbolForTechnicals: (token: number) => void;
  onUpdateHolding: (
    token: number,
    quantity: number,
    averagePrice: number,
  ) => Promise<{ ok: boolean; error?: string }>;
  onDeleteHolding: (token: number) => Promise<{ ok: boolean; error?: string }>;
  onNotify?: (message: string) => void;
}

function splitIndianNumber(value: number): { whole: string; decimals: string } {
  const isNeg = value < 0;
  const abs = Math.abs(value);
  const formatted = abs.toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const [intPart, decPart] = formatted.split('.');
  return {
    whole: `${isNeg ? '-' : ''}${intPart}`,
    decimals: `.${decPart}`,
  };
}

function formatIndianSigned(value: number): string {
  const abs = Math.abs(value).toLocaleString('en-IN', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return value < 0 ? `-${abs}` : abs;
}


/** Thin 10x5 chevron drawn to match the live sort arrow's size (our own SVG, no icon font). */
function SortChevron({ down }: { down: boolean }) {
  return (
    <svg viewBox="0 0 10 5" width="10" height="5" fill="none" stroke="currentColor" strokeWidth="1.2" style={down ? { transform: 'rotate(180deg)' } : undefined}>
      <polyline points="0.6,4.6 5,0.7 9.4,4.6" />
    </svg>
  );
}

export function HoldingsView({
  holdings,
  quotes,
  onOpenOrderModal,
  onSelectSymbolForTechnicals,
  onUpdateHolding,
  onDeleteHolding,
  onNotify,
}: HoldingsViewProps) {
  const [activeTab, setActiveTab] = useState<HoldingTab>('equity');
  usePageTitle(
    activeTab === 'all'
      ? 'holdings_all'
      : activeTab === 'mutual_funds'
        ? 'holdings_mutual_funds'
        : 'holdings_equity',
  );
  const [subFilter, setSubFilter] = useState<EquitySubFilter>('All equity');
  const [searchQuery, setSearchQuery] = useState('');
  const [barMode, setBarMode] = useState<BarMode>('current');
  // Hovered allocation block: the tooltip is drawn in a fixed layer so it can sit
  // left of the first block (over the watchlist) like live, and its value is read
  // from the latest render so it refreshes with every price tick.
  const [barTip, setBarTip] = useState<{ key: string; rect: DOMRect } | null>(null);
  // Live redraws the allocation chart every second, so its tooltip blinks
  // (re-fades in) with the refreshed value once a second. Mirror that.
  const [barTipTick, setBarTipTick] = useState(0);
  const barTipKey = barTip?.key;
  useEffect(() => {
    if (!barTipKey) return;
    const id = window.setInterval(() => setBarTipTick((n) => n + 1), 1000);
    return () => window.clearInterval(id);
  }, [barTipKey]);
  useEffect(() => {
    if (!barTip) return;
    const hide = () => setBarTip(null);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('resize', hide);
    return () => {
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('resize', hide);
    };
  }, [barTip]);
  const [sort, setSort] = useState<{ key: SortKey; dir: 'asc' | 'desc' } | null>(null);
  const [mutualFunds, setMutualFunds] = useState<MutualFundHolding[]>(INITIAL_MUTUAL_FUNDS);

  // Three-dot action dropdown & Edit modal state
  const [openMenu, setOpenMenu] = useState<{
    key: string;
    top: number;
    right: number;
    openUpward: boolean;
  } | null>(null);
  const [editingRow, setEditingRow] = useState<UnifiedHoldingRow | null>(null);
  const [editQty, setEditQty] = useState('');
  const [editAvg, setEditAvg] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [editSaving, setEditSaving] = useState(false);

  // Analytics / Family modal
  const [analyticsOpen, setAnalyticsOpen] = useState(false);

  const tableContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!openMenu && !editingRow && !analyticsOpen) return;
    function handleOutside(e: MouseEvent) {
      if (!openMenu) return;
      const target = e.target as HTMLElement | null;
      if (target && target.closest('[data-holding-menu]')) return;
      setOpenMenu(null);
    }
    function handleKey(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setOpenMenu(null);
        setEditingRow(null);
        setAnalyticsOpen(false);
      }
    }
    function handleViewportChange() {
      if (openMenu) setOpenMenu(null);
    }
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleKey);
    window.addEventListener('scroll', handleViewportChange, true);
    window.addEventListener('resize', handleViewportChange);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleKey);
      window.removeEventListener('scroll', handleViewportChange, true);
      window.removeEventListener('resize', handleViewportChange);
    };
  }, [openMenu, editingRow, analyticsOpen]);

  const equityRows = useMemo<UnifiedHoldingRow[]>(
    () =>
      holdings.map((h) => {
        const metrics = computeHoldingMetrics(h, quotes[h.token]);
        return {
          key: `eq-${h.token}`,
          type: 'equity',
          symbol: h.symbol,
          t1Quantity: h.t1Quantity,
          token: h.token,
          quantity: h.quantity,
          averagePrice: h.averagePrice,
          investedValue: h.investedValue,
          ltp: metrics.ltp,
          prevValue: metrics.prevValue,
          currentValue: metrics.currentValue,
          pnl: metrics.pnl,
          pnlPercent: metrics.pnlPercent,
          dayPnl: metrics.dayPnl,
          dayChangePercent: metrics.dayChangePercent,
        };
      }),
    [holdings, quotes],
  );

  const mutualFundRows = useMemo<UnifiedHoldingRow[]>(
    () =>
      mutualFunds.map((mf) => {
        const investedValue = Math.round(mf.units * mf.avgNav * 100) / 100;
        const currentValue = Math.round(mf.units * mf.ltpNav * 100) / 100;
        const pnl = Math.round((currentValue - investedValue) * 100) / 100;
        const pnlPercent =
          investedValue > 0 ? Math.round((pnl / investedValue) * 10000) / 100 : 0;
        const prevNav = mf.ltpNav / (1 + mf.dayChangePct / 100);
        const prevValue = Math.round(mf.units * prevNav * 100) / 100;
        const dayPnl = Math.round((currentValue - prevValue) * 100) / 100;
        return {
          key: mf.id,
          type: 'mutual_funds',
          symbol: mf.symbol,
          subtitle: mf.amc,
          quantity: mf.units,
          averagePrice: mf.avgNav,
          investedValue,
          ltp: mf.ltpNav,
          prevValue,
          currentValue,
          pnl,
          pnlPercent,
          dayPnl,
          dayChangePercent: mf.dayChangePct,
        };
      }),
    [mutualFunds],
  );

  const tabRows = useMemo(() => {
    if (activeTab === 'equity') return equityRows;
    if (activeTab === 'mutual_funds') return mutualFundRows;
    return [...equityRows, ...mutualFundRows];
  }, [activeTab, equityRows, mutualFundRows]);

  const filteredRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tabRows.filter((r) => {
      if (subFilter === 'Gainers' && r.pnl < 0) return false;
      if (subFilter === 'Losers' && r.pnl >= 0) return false;
      if (subFilter === 'T1 holdings' && (!r.t1Quantity || r.t1Quantity <= 0)) return false;
      if (q) {
        return (
          r.symbol.toLowerCase().includes(q) ||
          (r.subtitle && r.subtitle.toLowerCase().includes(q))
        );
      }
      return true;
    });
  }, [tabRows, subFilter, searchQuery]);

  const totals = useMemo(() => computeHoldingsTotals(filteredRows), [filteredRows]);

  // Column sort: clicking a header sorts ascending, clicking again flips the direction.
  const sortedRows = useMemo(() => {
    // Unsorted view lists holdings A to Z by symbol, like the live page.
    if (!sort) return [...filteredRows].sort((a, b) => a.symbol.localeCompare(b.symbol));
    const dir = sort.dir === 'asc' ? 1 : -1;
    return [...filteredRows].sort((a, b) => {
      const av = a[sort.key];
      const bv = b[sort.key];
      if (typeof av === 'string' && typeof bv === 'string') return av.localeCompare(bv) * dir;
      return ((av as number) - (bv as number)) * dir;
    });
  }, [filteredRows, sort]);

  function toggleSort(key: SortKey) {
    setSort((prev) =>
      prev?.key === key ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' },
    );
  }
  const sortedCls = (key: SortKey) => (sort?.key === key ? ' is-sorted' : '');

  const barSegments = useMemo(() => {
    const raw = filteredRows.map((row, idx) => {
      const val =
        barMode === 'current'
          ? row.currentValue
          : barMode === 'invested'
            ? row.investedValue
            : Math.abs(row.pnl);
      return {
        key: row.key,
        symbol: row.symbol,
        value: val,
        signedValue:
          barMode === 'current'
            ? row.currentValue
            : barMode === 'invested'
              ? row.investedValue
              : row.pnl,
        color: BAR_COLORS[idx % BAR_COLORS.length],
      };
    });
    const sum = raw.reduce((acc, s) => acc + s.value, 0);
    return raw
      .map((s) => ({
        ...s,
        pct: sum > 0 ? (s.value / sum) * 100 : 0,
      }))
      .sort((a, b) => b.value - a.value);
  }, [filteredRows, barMode]);

  const barHeadlineValue =
    barMode === 'current'
      ? totals.current
      : barMode === 'invested'
        ? totals.investment
        : totals.totalPnl;

  function openEditModal(row: UnifiedHoldingRow) {
    setOpenMenu(null);
    setEditingRow(row);
    setEditQty(String(row.quantity));
    setEditAvg(row.averagePrice.toFixed(2));
    setEditError(null);
  }

  async function handleSaveEdit(e: FormEvent) {
    e.preventDefault();
    if (!editingRow) return;
    setEditError(null);
    const qtyNum = Number(editQty);
    const avgNum = Number(editAvg);
    if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
      setEditError('Quantity must be greater than zero.');
      return;
    }
    if (!Number.isFinite(avgNum) || avgNum <= 0) {
      setEditError('Average cost must be greater than zero.');
      return;
    }

    if (editingRow.type === 'equity' && editingRow.token !== undefined) {
      setEditSaving(true);
      try {
        const res = await onUpdateHolding(editingRow.token, qtyNum, avgNum);
        if (!res.ok) {
          setEditError(res.error || 'Could not update holding.');
          return;
        }
        setEditingRow(null);
      } finally {
        setEditSaving(false);
      }
    } else {
      setMutualFunds((prev) =>
        prev.map((m) =>
          m.id === editingRow.key
            ? { ...m, units: Number(qtyNum.toFixed(2)), avgNav: Number(avgNum.toFixed(2)) }
            : m,
        ),
      );
      onNotify?.(`Updated ${editingRow.symbol} holding.`);
      setEditingRow(null);
    }
  }

  async function handleDeleteRow(row: UnifiedHoldingRow) {
    setOpenMenu(null);
    if (row.type === 'equity' && row.token !== undefined) {
      const res = await onDeleteHolding(row.token);
      if (!res.ok && res.error) {
        onNotify?.(res.error);
      }
    } else {
      setMutualFunds((prev) => prev.filter((m) => m.id !== row.key));
      onNotify?.(`Removed ${row.symbol} from mutual fund holdings.`);
    }
  }

  function handleInvestMoreMf(mfId: string) {
    setOpenMenu(null);
    const target = mutualFunds.find((m) => m.id === mfId);
    if (!target) return;
    const addedUnits = Number((5000 / target.ltpNav).toFixed(2));
    setMutualFunds((prev) =>
      prev.map((m) => {
        if (m.id !== mfId) return m;
        const totalUnits = Number((m.units + addedUnits).toFixed(2));
        const totalCost = m.units * m.avgNav + addedUnits * m.ltpNav;
        return {
          ...m,
          units: totalUnits,
          avgNav: Number((totalCost / totalUnits).toFixed(2)),
        };
      }),
    );
    onNotify?.(`Added ₹5,000 SIP order (${addedUnits} units) to ${target.symbol}.`);
  }

  function handleDownloadCsv() {
    const headers = [
      'Instrument',
      'Qty.',
      'Avg. cost',
      'LTP',
      'Invested',
      'Cur. val',
      'P&L',
      'Net chg.',
      'Day chg.',
    ];
    const lines = [
      headers.join(','),
      ...filteredRows.map((r) =>
        [
          `"${r.symbol}"`,
          r.quantity,
          r.averagePrice.toFixed(2),
          r.ltp.toFixed(2),
          r.investedValue.toFixed(2),
          r.currentValue.toFixed(2),
          r.pnl.toFixed(2),
          `${r.pnlPercent.toFixed(2)}%`,
          `${r.dayChangePercent.toFixed(2)}%`,
        ].join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `holdings-${activeTab}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const tabs: { id: HoldingTab; label: string }[] = [
    { id: 'all', label: 'All' },
    { id: 'equity', label: 'Equity' },
    { id: 'mutual_funds', label: 'Mutual funds' },
  ];

  const activeMenuRow = useMemo(
    () => (openMenu ? filteredRows.find((r) => r.key === openMenu.key) ?? null : null),
    [openMenu, filteredRows],
  );

  const invParts = splitIndianNumber(totals.investment);
  const curParts = splitIndianNumber(totals.current);
  const dayParts = splitIndianNumber(totals.dayPnl);
  const pnlParts = splitIndianNumber(totals.totalPnl);

  return (
    <div className="w-full">
      {/* Top Sub-Tab Bar (.app .page-nav): All | Equity | Mutual funds */}
      <div className="px-[10px] lg:px-[20px] xl:px-[35px] border-b border-[var(--color-border-default)]">
        <div
          role="tablist"
          aria-label="Holdings categories"
          className="flex items-center"
        >
          {tabs.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={() => setActiveTab(tab.id)}
                className={`relative px-[16px] py-[14px] text-[12px] leading-none transition-colors cursor-pointer whitespace-nowrap border-b-2 ${
                  isActive
                    ? 'text-[#FF5722] font-bold border-[#FF5722]'
                    : 'text-[var(--color-text-default)] hover:text-[#FF5722] hover:border-[#FF5722] font-normal border-transparent'
                }`}
              >
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Holdings Content (.app .page-content: padding 20px 20px 20px 30px) */}
      <div className="px-[20px] py-[20px] xl:pl-[30px] xl:pr-[20px]">
        {/* Toolbar Row (.data-table-header): Holdings (N) + Filter Select | Search + Family + Analytics + Download */}
        <div className="flex flex-wrap items-center justify-between gap-3 pb-[10px]">
          <div className="holdings-title-group flex items-center">
            <h1 className="text-[16px] font-normal text-[var(--color-text-default)] mr-[10px]">
              Holdings ({filteredRows.length})
            </h1>

            <div className="relative ml-[10px]">
              <select
                aria-label="Filter holdings type"
                value={subFilter}
                onChange={(e) => setSubFilter(e.target.value as EquitySubFilter)}
                className="holdings-filter appearance-none h-[30px] min-w-[125px] pl-[15px] pr-8 text-[12px] bg-[var(--color-bg-default)] border border-[var(--color-border-default)] rounded-[3px] text-[var(--color-text-default)] focus:outline-none focus:border-[var(--color-border-6)] cursor-pointer"
              >
                <option value="All equity">
                  {activeTab === 'mutual_funds'
                    ? 'All funds'
                    : activeTab === 'all'
                      ? 'All holdings'
                      : 'All equity'}
                </option>
                <option value="Gainers">Gainers</option>
                <option value="Losers">Losers</option>
                {activeTab !== 'mutual_funds' && (
                  <option value="T1 holdings">T1 holdings</option>
                )}
              </select>
              <ChevronDown className="w-3.5 h-3.5 text-[var(--color-text-1)] absolute right-2 top-1/2 -translate-y-1/2 pointer-events-none" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-[12px] text-[12px]">
            <div className="holdings-search relative w-32 sm:w-[136px]">
              <Search className="w-3.5 h-3.5 text-[var(--color-text-1)] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search"
                aria-label="Search holdings"
                className="w-full h-[30px] pl-8 pr-2.5 text-[12px] bg-[var(--color-bg-default)] border border-[var(--color-border-default)] rounded-[3px] text-[var(--color-text-default)] placeholder:text-[var(--color-text-1)] focus:outline-none focus:border-[var(--color-border-6)]"
              />
            </div>

            <button
              type="button"
              onClick={() => onNotify?.('Family portfolio linking is available in paper admin mode.')}
              className="holdings-action-link inline-flex items-center gap-[5px] text-[var(--color-text-4)] hover:text-[#FF5722] active:text-[#FF5722] transition-colors cursor-pointer"
            >
              <Users className="w-3.5 h-3.5" />
              <span>Family</span>
            </button>

            <button
              type="button"
              onClick={() => setAnalyticsOpen(true)}
              className="holdings-action-link inline-flex items-center gap-[5px] text-[var(--color-text-4)] hover:text-[#FF5722] active:text-[#FF5722] transition-colors cursor-pointer"
            >
              <svg viewBox="0 0 100 100" className="donut-chart-icon w-[11px] h-[11px]" aria-hidden="true">
                <path fill="#2cb9ff" d="M50,97A47,47,0,1,1,97,50C96.79,75.88,75.88,97,50,97Zm0-71.64A24.75,24.75,0,1,0,74.64,50.21,24.74,24.74,0,0,0,50,25.36Z" />
                <path fill="#0054c6" d="M87.06,78.78A46.3,46.3,0,0,1,50,97,47,47,0,1,1,87.06,21.22L69.46,34.68a24.75,24.75,0,1,0,0,30.43Z" />
              </svg>
              <span>Analytics</span>
            </button>

            <button
              type="button"
              onClick={handleDownloadCsv}
              className="holdings-action-link inline-flex items-center gap-[5px] text-[var(--color-text-4)] hover:text-[#FF5722] active:text-[#FF5722] transition-colors cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download</span>
            </button>
          </div>
        </div>

        {/* 4-Column Summary KPI Strip (.holdings .stats) */}
        <div className="summary-grid grid grid-cols-2 md:grid-cols-4 gap-6 border-t border-[var(--color-border-default)] py-[20px] px-[4px]">
          <div>
            <div className="summary-label text-[12px] text-[var(--color-text-1)] mb-[5px]">Total investment</div>
            <div className="summary-value-row flex items-center flex-wrap tabular-nums">
              <h1 className="holdings-summary-value tabular-nums text-[var(--color-text-default)] m-0">
                <span className="amount-integer text-[18px] font-semibold">
                  {invParts.whole}
                </span>
                <span className="text-[9px] font-semibold">{invParts.decimals}</span>
              </h1>
            </div>
          </div>

          <div>
            <div className="summary-label text-[12px] text-[var(--color-text-1)] mb-[5px]">Current value</div>
            <div className="summary-value-row flex items-center flex-wrap tabular-nums">
              <h1 className="holdings-summary-value tabular-nums text-[var(--color-text-default)] m-0">
                <span className="amount-integer text-[18px] font-semibold">
                  {curParts.whole}
                </span>
                <span className="text-[9px] font-semibold">{curParts.decimals}</span>
              </h1>
            </div>
          </div>

          <div>
            <div className="summary-label text-[12px] text-[var(--color-text-1)] mb-[5px]">Day&apos;s P&amp;L</div>
            <div className="summary-value-row flex items-center flex-wrap tabular-nums">
              <h1 className={`holdings-summary-value m-0 ${getWorkspaceChangeColorClass(totals.dayPnl)}`}>
                <span className="amount-integer text-[18px] font-semibold">
                  {dayParts.whole}
                </span>
                <span className="text-[9px] font-semibold">{dayParts.decimals}</span>
              </h1>
              <span
                className={`ml-[10px] text-[10.8px] font-normal px-[7px] py-[4px] rounded-[5px] leading-none ${
                  totals.dayPnl >= 0
                    ? 'bg-[#4caf501a] text-[var(--color-text-8)]'
                    : 'bg-[#ff57221a] text-[var(--color-text-7)]'
                }`}
              >
                {totals.dayPnlPct >= 0 ? '+' : ''}
                {totals.dayPnlPct.toFixed(2)}%
              </span>
            </div>
          </div>

          <div>
            <div className="summary-label text-[12px] text-[var(--color-text-1)] mb-[5px]">Total P&amp;L</div>
            <div className="summary-value-row flex items-center flex-wrap tabular-nums">
              <h1 className={`holdings-summary-value m-0 ${getWorkspaceChangeColorClass(totals.totalPnl)}`}>
                <span className="amount-integer text-[18px] font-semibold">
                  {pnlParts.whole}
                </span>
                <span className="text-[9px] font-semibold">{pnlParts.decimals}</span>
              </h1>
              <span
                className={`ml-[10px] text-[10.8px] font-normal px-[7px] py-[4px] rounded-[5px] leading-none ${
                  totals.totalPnl >= 0
                    ? 'bg-[#4caf501a] text-[var(--color-text-8)]'
                    : 'bg-[#ff57221a] text-[var(--color-text-7)]'
                }`}
              >
                {totals.totalPnlPct >= 0 ? '+' : ''}
                {totals.totalPnlPct.toFixed(2)}%
              </span>
            </div>
          </div>
        </div>

        {/* Holdings Table (.data-table) */}
        {filteredRows.length === 0 ? (
          <div className="py-10 px-4 text-center border border-[var(--color-border-default)] bg-[var(--color-bg-default)] rounded text-xs text-[var(--color-text-1)]">
            {searchQuery.trim()
              ? 'No holdings match your search.'
              : activeTab === 'mutual_funds'
                ? 'No mutual fund holdings in your portfolio.'
                : 'No holdings yet. Buy any equity with product type CNC to track holdings here.'}
          </div>
        ) : (
          <>
            <div
              ref={tableContainerRef}
              data-testid="holdings-table-wrapper"
              className="overflow-x-auto lg:overflow-x-visible overflow-y-hidden border-t border-[var(--color-border-1)]"
            >
              <table className="holdings-table w-full text-[14px] text-left border-collapse">
                <thead>
                  <tr className="border-b border-[var(--color-border-1)] text-[12px] text-[var(--color-text-1)]">
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal border-r border-[var(--color-border-1)] min-w-[112px]${sortedCls('symbol')}`}
                      aria-sort={sort?.key === 'symbol' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('symbol')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        Instrument
                      </button>
                      <span className={`sort-arrow${sort?.key === 'symbol' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'symbol' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal text-right whitespace-nowrap${sortedCls('quantity')}`}
                      aria-sort={sort?.key === 'quantity' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('quantity')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        {activeTab === 'mutual_funds' ? 'Units' : 'Qty.'}
                      </button>
                      <span className={`sort-arrow${sort?.key === 'quantity' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'quantity' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal text-right whitespace-nowrap${sortedCls('averagePrice')}`}
                      aria-sort={sort?.key === 'averagePrice' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('averagePrice')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        {activeTab === 'mutual_funds' ? 'Avg. NAV' : 'Avg. cost'}
                      </button>
                      <span className={`sort-arrow${sort?.key === 'averagePrice' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'averagePrice' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal text-right border-r border-[var(--color-border-1)] whitespace-nowrap${sortedCls('ltp')}`}
                      aria-sort={sort?.key === 'ltp' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('ltp')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        {activeTab === 'mutual_funds' ? 'NAV' : 'LTP'}
                      </button>
                      <span className={`sort-arrow${sort?.key === 'ltp' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'ltp' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal text-right whitespace-nowrap${sortedCls('investedValue')}`}
                      aria-sort={sort?.key === 'investedValue' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('investedValue')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        Invested
                      </button>
                      <span className={`sort-arrow${sort?.key === 'investedValue' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'investedValue' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal text-right whitespace-nowrap${sortedCls('currentValue')}`}
                      aria-sort={sort?.key === 'currentValue' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('currentValue')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        Cur. val
                      </button>
                      <span className={`sort-arrow${sort?.key === 'currentValue' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'currentValue' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal text-right bg-[var(--color-bg-1)] whitespace-nowrap${sortedCls('pnl')}`}
                      aria-sort={sort?.key === 'pnl' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('pnl')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        P&amp;L
                      </button>
                      <span className={`sort-arrow${sort?.key === 'pnl' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'pnl' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal text-right whitespace-nowrap${sortedCls('pnlPercent')}`}
                      aria-sort={sort?.key === 'pnlPercent' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('pnlPercent')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        Net chg.
                      </button>
                      <span className={`sort-arrow${sort?.key === 'pnlPercent' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'pnlPercent' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th
                      className={`sortable-th relative py-[12px] px-[6px] xl:px-[10px] font-normal text-right whitespace-nowrap${sortedCls('dayChangePercent')}`}
                      aria-sort={sort?.key === 'dayChangePercent' ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
                      onClick={() => toggleSort('dayChangePercent')}
                    >
                      <button type="button" className="sort-handle cursor-pointer">
                        Day chg.
                      </button>
                      <span className={`sort-arrow${sort?.key === 'dayChangePercent' ? ' is-active' : ''}`} aria-hidden="true">
                        <SortChevron down={sort?.key === 'dayChangePercent' && sort.dir === 'desc'} />
                      </span>
                    </th>
                    <th className="py-[12px] px-0 w-[24px] font-normal text-right" aria-label="Row actions" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-[var(--color-border-1)]">
                  {sortedRows.map((row) => {
                    const isMenuOpen = openMenu?.key === row.key;
                    return (
                      <tr
                        key={row.key}
                        data-testid="holding-row"
                        className="group hover:bg-[#EFEAE5] dark:hover:bg-[#2B2521] transition-colors"
                      >
                        <td className={`py-[10px] px-[6px] xl:px-[10px] border-r border-[var(--color-border-1)] max-w-[180px] xl:max-w-[235px]${sortedCls('symbol')}`}>
                          <div className="flex items-center gap-1.5 min-w-0">
                            {row.type === 'equity' && row.token !== undefined ? (
                              <button
                                type="button"
                                title={row.symbol}
                                onClick={() => onSelectSymbolForTechnicals(row.token!)}
                                className="font-normal text-[14px] text-[var(--color-text-default)] hover:text-[#FF5722] active:text-[#FF5722] cursor-pointer text-left truncate transition-colors"
                              >
                                {row.symbol}
                              </button>
                            ) : (
                              <span
                                title={row.symbol}
                                className="font-normal text-[14px] text-[var(--color-text-default)] truncate"
                              >
                                {row.symbol}
                              </span>
                            )}
                            {row.type === 'mutual_funds' && activeTab === 'all' && (
                              <span className="text-[9.5px] px-1 py-0.2 bg-[#F1F5F9] dark:bg-[#262626] text-[var(--color-text-4)] rounded shrink-0">
                                MF
                              </span>
                            )}
                            {subFilter === 'T1 holdings' &&
                            row.t1Quantity &&
                            row.t1Quantity > 0 ? (
                              <span className="text-[9.5px] px-1 py-0.2 bg-[#EFF6FF] dark:bg-[#1D2B3D] text-[var(--color-text-4)] rounded shrink-0">
                                T1:{row.t1Quantity}
                              </span>
                            ) : null}
                          </div>
                          {row.subtitle && (
                            <div className="text-[11px] text-[var(--color-text-1)] mt-0.5 truncate">{row.subtitle}</div>
                          )}
                        </td>

                        <td className={`py-[10px] px-[6px] xl:px-[10px] text-right tabular-nums text-[var(--color-text-default)] whitespace-nowrap${sortedCls('quantity')}`}>
                          {row.type === 'mutual_funds' ? row.quantity.toFixed(2) : row.quantity}
                        </td>

                        <td className={`py-[10px] px-[6px] xl:px-[10px] text-right tabular-nums text-[var(--color-text-default)] whitespace-nowrap${sortedCls('averagePrice')}`}>
                          {formatPrice(row.averagePrice)}
                        </td>

                        <td className={`py-[10px] px-[6px] xl:px-[10px] text-right tabular-nums text-[var(--color-text-default)] border-r border-[var(--color-border-1)] whitespace-nowrap${sortedCls('ltp')}`}>
                          {formatPrice(row.ltp)}
                        </td>

                        <td className={`py-[10px] px-[6px] xl:px-[10px] text-right tabular-nums text-[var(--color-text-default)] whitespace-nowrap${sortedCls('investedValue')}`}>
                          {formatPrice(row.investedValue)}
                        </td>

                        <td className={`py-[10px] px-[6px] xl:px-[10px] text-right tabular-nums text-[var(--color-text-default)] whitespace-nowrap${sortedCls('currentValue')}`}>
                          {formatPrice(row.currentValue)}
                        </td>

                        <td className={`py-[10px] px-[6px] xl:px-[10px] text-right tabular-nums bg-[var(--color-bg-1)] group-hover:bg-[#E7E0D9] dark:group-hover:bg-[#322B26] transition-colors whitespace-nowrap ${getWorkspaceChangeColorClass(row.pnl)}${sortedCls('pnl')}`}
                        >
                          {formatIndianSigned(row.pnl)}
                        </td>

                        <td className={`py-[10px] px-[6px] xl:px-[10px] text-right tabular-nums text-[10.8px] whitespace-nowrap ${getWorkspaceChangeColorClass(row.pnlPercent)}${sortedCls('pnlPercent')}`}
                        >
                          {row.pnlPercent >= 0 ? '+' : ''}
                          {row.pnlPercent.toFixed(2)}%
                        </td>

                        <td className={`py-[10px] px-[6px] xl:px-[10px] text-right tabular-nums text-[10.8px] whitespace-nowrap${sortedCls('dayChangePercent')}`}>
                          <span className={getWorkspaceChangeColorClass(row.dayChangePercent)}>
                            {row.dayChangePercent >= 0 ? '+' : ''}
                            {row.dayChangePercent.toFixed(2)}%
                          </span>
                        </td>

                        {/* Three-Dot Action Menu shown only on row hover (or while open) */}
                        <td className="py-[10px] px-0 text-right w-[24px]">
                          <div
                            data-holding-menu
                            className={`inline-flex justify-end transition-opacity ${
                              isMenuOpen
                                ? 'opacity-100 pointer-events-auto'
                                : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto group-focus-within:opacity-100 group-focus-within:pointer-events-auto'
                            }`}
                          >
                            <button
                              type="button"
                              data-row-dots
                              aria-label={`Actions for ${row.symbol}`}
                              aria-haspopup="menu"
                              aria-expanded={isMenuOpen}
                              onClick={(e) => {
                                if (isMenuOpen) {
                                  setOpenMenu(null);
                                  return;
                                }
                                const rect = e.currentTarget.getBoundingClientRect();
                                const openUpward = window.innerHeight - rect.bottom < 220;
                                setOpenMenu({
                                  key: row.key,
                                  top: openUpward ? rect.top - 4 : rect.bottom + 4,
                                  right: Math.max(8, window.innerWidth - rect.right),
                                  openUpward,
                                });
                              }}
                              className={`w-6 h-6 rounded-[3px] flex items-center justify-center transition-colors cursor-pointer ${
                                isMenuOpen
                                  ? 'bg-[#D7C9BE] dark:bg-[#41352E] text-[#2E211B] dark:text-[#F0E6DF]'
                                  : 'text-[#3D2E27] dark:text-[#D4C7BE] hover:bg-[#D7C9BE] dark:hover:bg-[#41352E] hover:text-[#2E211B] dark:hover:text-[#F0E6DF]'
                              }`}
                            >
                              <svg viewBox="0 0 16 16" fill="currentColor" className="w-4 h-4" aria-hidden="true">
                                <circle cx="8" cy="3.2" r="1.65" />
                                <circle cx="8" cy="8" r="1.65" />
                                <circle cx="8" cy="12.8" r="1.65" />
                              </svg>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>

                {/* Bold Summary Total Footer Row (.data-table table tfoot tr td) */}
                <tfoot>
                  <tr className="holdings-total-row border-t border-[var(--color-border-1)] font-semibold text-[14px] tabular-nums">
                    <td colSpan={3} className="py-[10px] px-[6px] xl:px-[10px]" />
                    <td className="py-[10px] px-[6px] xl:px-[10px] text-right text-[var(--color-text-default)]">
                      Total
                    </td>
                    <td className="py-[10px] px-[6px] xl:px-[10px] text-right text-[var(--color-text-default)] whitespace-nowrap">
                      {formatPrice(totals.investment)}
                    </td>
                    <td className="py-[10px] px-[6px] xl:px-[10px] text-right text-[var(--color-text-default)] whitespace-nowrap">
                      {formatPrice(totals.current)}
                    </td>
                    <td
                      className={`py-[10px] px-[6px] xl:px-[10px] text-right bg-[var(--color-bg-1)] whitespace-nowrap ${getWorkspaceChangeColorClass(totals.totalPnl)}`}
                    >
                      {formatIndianSigned(totals.totalPnl)}
                    </td>
                    <td
                      className={`net-change-percent py-[10px] px-[6px] xl:px-[10px] text-right text-[14px] whitespace-nowrap ${getWorkspaceChangeColorClass(totals.totalPnlPct)}`}
                    >
                      {totals.totalPnlPct >= 0 ? '+' : ''}
                      {totals.totalPnlPct.toFixed(2)}%
                    </td>
                    <td className="py-[10px] px-[6px] xl:px-[10px] text-right text-[14px] whitespace-nowrap">
                      <span className="text-[var(--color-text-default)]">
                        {formatIndianSigned(totals.dayPnl)}
                      </span>{' '}
                      <span className={getWorkspaceChangeColorClass(totals.dayPnl)}>
                        ({totals.dayPnlPct.toFixed(2)}%)
                      </span>
                    </td>
                    <td className="py-[10px] px-0 w-[24px]" />
                  </tr>
                </tfoot>
              </table>
            </div>

            {/* Bottom Full-Width Stacked Allocation Bar (.holdings-treemap) */}
            <div className="mt-[20px]">
              <div
                aria-label="Holdings allocation breakdown bar"
                className="holdings-chart-bar h-[72px] w-full flex rounded-[2px] bg-[var(--color-bg-1)]"
              >
                {barSegments.map((seg) => (
                  <div
                    key={seg.key}
                    role="img"
                    aria-label={`${seg.symbol} (₹${seg.signedValue.toFixed(2)})`}
                    onMouseEnter={(e) => setBarTip({ key: seg.key, rect: e.currentTarget.getBoundingClientRect() })}
                    onMouseLeave={() => setBarTip((t) => (t?.key === seg.key ? null : t))}
                    style={{
                      flex: `${Math.max(seg.pct, 1.5)} 1 0%`,
                      backgroundColor: seg.color,
                    }}
                    className="chart-segment relative h-full"
                  />
                ))}
              </div>

              {barTip &&
                (() => {
                  const seg = barSegments.find((x) => x.key === barTip.key);
                  if (!seg) return null;
                  return createPortal(
                    <div
                      key={`${barTip.key}-${barTipTick}`}
                      className="holdings-bar-tip"
                      role="tooltip"
                      style={{
                        right: window.innerWidth - barTip.rect.left + 11,
                        top: barTip.rect.top + barTip.rect.height / 2,
                      }}
                    >
                      {seg.symbol} (₹{seg.signedValue.toFixed(2)})
                    </div>,
                    document.body,
                  );
                })()}

              <div className="chart-footer flex flex-wrap items-center justify-between gap-3 py-[10px]">
                <div className="text-[16px] font-normal tabular-nums text-[var(--color-text-default)]">
                  {barHeadlineValue < 0 ? '-' : ''}₹
                  {Math.abs(barHeadlineValue).toLocaleString('en-IN', {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                  })}
                </div>

                <div
                  role="radiogroup"
                  aria-label="Allocation bar metric"
                  className="chart-radio-group flex items-center gap-5 text-[12px] text-[var(--color-text-1)]"
                >
                  {(
                    [
                      { id: 'current', label: 'Current value' },
                      { id: 'invested', label: 'Invested' },
                      { id: 'pnl', label: 'P&L' },
                    ] as { id: BarMode; label: string }[]
                  ).map((opt) => (
                    <label
                      key={opt.id}
                      className="inline-flex items-center gap-1.5 cursor-pointer select-none"
                    >
                      <input
                        type="radio"
                        name="holdings-bar-mode"
                        checked={barMode === opt.id}
                        onChange={() => setBarMode(opt.id)}
                        className="accent-[#4184F3] cursor-pointer"
                      />
                      <span className="font-normal">
                        {opt.label}
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Floating Three-Dot Action Menu (rendered outside overflow-x-auto table) */}
      {openMenu && activeMenuRow && (
        <div
          data-holding-menu
          role="menu"
          aria-label={`${activeMenuRow.symbol} options`}
          style={{
            top: openMenu.top,
            right: openMenu.right,
          }}
          className={`fixed z-50 w-44 bg-white dark:bg-[#1E1E1E] border border-[#E5E5E5] dark:border-[#333333] rounded-[4px] shadow-lg py-1 text-left text-[12px] ${
            openMenu.openUpward ? '-translate-y-full' : ''
          }`}
        >
          {activeMenuRow.type === 'equity' && activeMenuRow.token !== undefined ? (
            <>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenOrderModal(activeMenuRow.token!, 'BUY');
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-[#444444] dark:text-[#E0E0E0] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-[#4184F3]" />
                <span>Add / Buy</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onOpenOrderModal(activeMenuRow.token!, 'SELL');
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-[#444444] dark:text-[#E0E0E0] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] cursor-pointer"
              >
                <TrendingDown className="w-3.5 h-3.5 text-[#FF5722]" />
                <span>Exit / Sell</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenMenu(null);
                  onSelectSymbolForTechnicals(activeMenuRow.token!);
                }}
                className="w-full px-3 py-1.5 flex items-center gap-2 text-[#444444] dark:text-[#E0E0E0] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] cursor-pointer"
              >
                <Activity className="w-3.5 h-3.5 text-[#9B9B9B]" />
                <span>Technicals</span>
              </button>
            </>
          ) : (
            <button
              type="button"
              role="menuitem"
              onClick={() => handleInvestMoreMf(activeMenuRow.key)}
              className="w-full px-3 py-1.5 flex items-center gap-2 text-[#444444] dark:text-[#E0E0E0] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5 text-[#4184F3]" />
              <span>Invest ₹5,000 SIP</span>
            </button>
          )}

          <div className="my-1 border-t border-[#EEEEEE] dark:border-[#2C2C2C]" />

          <button
            type="button"
            role="menuitem"
            onClick={() => openEditModal(activeMenuRow)}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-[#444444] dark:text-[#E0E0E0] hover:bg-[#F5F7FA] dark:hover:bg-[#262626] cursor-pointer"
          >
            <Pencil className="w-3.5 h-3.5 text-[#9B9B9B]" />
            <span>Edit holding</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onClick={() => handleDeleteRow(activeMenuRow)}
            className="w-full px-3 py-1.5 flex items-center gap-2 text-[#FF5722] dark:text-[#F87171] hover:bg-[#FEF2F2] dark:hover:bg-[#2A1B1B] cursor-pointer"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Delete</span>
          </button>
        </div>
      )}

      {/* Edit Holding Modal */}
      {editingRow && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={`Edit ${editingRow.symbol} holding`}
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#1E1E1E] border border-[#E5E5E5] dark:border-[#333333] rounded w-full max-w-sm shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#EEEEEE] dark:border-[#2C2C2C] flex items-center justify-between">
              <h2 className="text-sm font-medium text-[#444444] dark:text-[#E0E0E0]">
                Edit holding · {editingRow.symbol}
              </h2>
              <button
                type="button"
                onClick={() => setEditingRow(null)}
                aria-label="Close edit holding modal"
                className="text-[#9B9B9B] hover:text-[#444444] dark:hover:text-[#E0E0E0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-5 space-y-4 text-xs">
              <div>
                <label
                  htmlFor="edit-holding-qty"
                  className="block text-[11px] text-[#666666] dark:text-[#A0A0A0] mb-1"
                >
                  {editingRow.type === 'mutual_funds' ? 'Units' : 'Quantity'}
                </label>
                <input
                  id="edit-holding-qty"
                  type="number"
                  step={editingRow.type === 'mutual_funds' ? '0.01' : '1'}
                  min={editingRow.type === 'mutual_funds' ? '0.01' : '1'}
                  required
                  value={editQty}
                  onChange={(e) => setEditQty(e.target.value)}
                  className="w-full px-3 py-2 text-xs tabular-nums bg-white dark:bg-[#121212] border border-[#E0E0E0] dark:border-[#333333] rounded focus:outline-none focus:border-[#4184F3]"
                />
              </div>

              <div>
                <label
                  htmlFor="edit-holding-avg"
                  className="block text-[11px] text-[#666666] dark:text-[#A0A0A0] mb-1"
                >
                  {editingRow.type === 'mutual_funds' ? 'Average NAV (₹)' : 'Average cost (₹)'}
                </label>
                <input
                  id="edit-holding-avg"
                  type="number"
                  step="0.05"
                  min="0.05"
                  required
                  value={editAvg}
                  onChange={(e) => setEditAvg(e.target.value)}
                  className="w-full px-3 py-2 text-xs tabular-nums bg-white dark:bg-[#121212] border border-[#E0E0E0] dark:border-[#333333] rounded focus:outline-none focus:border-[#4184F3]"
                />
              </div>

              {editError && (
                <p className="text-xs text-[#FF5722] dark:text-[#F87171]">{editError}</p>
              )}

              <div className="flex items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setEditingRow(null)}
                  className="px-4 py-2 text-xs border border-[#E0E0E0] dark:border-[#333333] rounded text-[#666666] dark:text-[#A0A0A0] hover:border-[#999999] cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="px-4 py-2 text-xs font-medium bg-[#4184F3] hover:bg-[#3367D6] disabled:opacity-50 text-white rounded cursor-pointer"
                >
                  {editSaving ? 'Saving...' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Holdings Analytics Breakdown Modal */}
      {analyticsOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Holdings analytics breakdown"
          className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4"
        >
          <div className="bg-white dark:bg-[#1E1E1E] border border-[#E5E5E5] dark:border-[#333333] rounded w-full max-w-md shadow-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-[#EEEEEE] dark:border-[#2C2C2C] flex items-center justify-between">
              <h2 className="text-sm font-medium text-[#444444] dark:text-[#E0E0E0]">
                Portfolio Weight Analytics
              </h2>
              <button
                type="button"
                onClick={() => setAnalyticsOpen(false)}
                aria-label="Close analytics"
                className="text-[#9B9B9B] hover:text-[#444444] dark:hover:text-[#E0E0E0] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-5 space-y-3 text-xs">
              {barSegments.map((seg) => (
                <div key={seg.key} className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-2 text-[#444444] dark:text-[#E0E0E0]">
                      <span
                        className="w-2.5 h-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: seg.color }}
                      />
                      <span>{seg.symbol}</span>
                    </span>
                    <span className="tabular-nums text-[#666666] dark:text-[#A0A0A0]">
                      ₹{formatPrice(seg.signedValue)} ({seg.pct.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-[#F0F0F0] dark:bg-[#2A2A2A] rounded overflow-hidden">
                    <div
                      className="h-full"
                      style={{
                        width: `${Math.min(100, seg.pct)}%`,
                        backgroundColor: seg.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

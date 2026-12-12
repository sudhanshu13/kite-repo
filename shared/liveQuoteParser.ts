import type { Instrument } from './types.ts';

export interface YahooChartMeta {
  regularMarketPrice?: number;
  previousClose?: number;
  chartPreviousClose?: number;
  fulldayChange?: number;
  regularMarketChangePercent?: number;
  regularMarketDayHigh?: number;
  regularMarketDayLow?: number;
  regularMarketVolume?: number;
  regularMarketTime?: number;
  gmtoffset?: number;
  fiftyTwoWeekHigh?: number;
  fiftyTwoWeekLow?: number;
  currentTradingPeriod?: {
    regular?: {
      start?: number;
      end?: number;
    };
  };
}

export interface YahooChartResponse {
  chart?: {
    result?: Array<{
      meta?: YahooChartMeta;
      timestamp?: number[];
      indicators?: {
        quote?: Array<{
          open?: Array<number | null>;
          high?: Array<number | null>;
          low?: Array<number | null>;
          close?: Array<number | null>;
          volume?: Array<number | null>;
        }>;
      };
    }>;
  };
}

export interface ParsedLiveQuoteSnapshot {
  token: number;
  ltp: number;
  open: number;
  high: number;
  low: number;
  prevClose: number;
  change: number;
  changePercent: number;
  volume: number;
  averagePrice: number;
  week52High: number;
  week52Low: number;
  timestamp: number;
  isMarketOpen: boolean;
  historyCloses: number[];
}

export function roundTick(price: number, tickSize = 0.05): number {
  const inv = Math.round(1 / tickSize);
  return Math.round(price * inv) / inv;
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/**
 * From a daily-bar chart (interval=1d), the close of the last trading day before the
 * day of the latest trade. Yahoo's meta.previousClose can lag a day for indices,
 * so this is the most reliable "yesterday's close".
 */
export function extractDailyPrevClose(payload: YahooChartResponse): number | undefined {
  const result = payload?.chart?.result?.[0];
  const meta = result?.meta;
  const timestamps = result?.timestamp ?? [];
  const closes = result?.indicators?.quote?.[0]?.close ?? [];
  if (!meta || timestamps.length === 0) return undefined;
  const offset = typeof meta.gmtoffset === 'number' ? meta.gmtoffset : 19800;
  const dayOf = (t: number) => Math.floor((t + offset) / 86400);
  const lastTrade =
    typeof meta.regularMarketTime === 'number' && meta.regularMarketTime > 0
      ? meta.regularMarketTime
      : timestamps[timestamps.length - 1];
  const lastDay = dayOf(lastTrade);
  for (let i = timestamps.length - 1; i >= 0; i--) {
    const c = closes[i];
    if (dayOf(timestamps[i]) < lastDay && typeof c === 'number' && Number.isFinite(c) && c > 0) {
      return c;
    }
  }
  return undefined;
}

export function parseYahooChartResponse(
  payload: YahooChartResponse,
  instrument: Instrument,
  nowMs = Date.now(),
  dailyPrevClose?: number,
): ParsedLiveQuoteSnapshot | null {
  const result = payload?.chart?.result?.[0];
  const meta = result?.meta;
  if (!meta || typeof meta.regularMarketPrice !== 'number' || meta.regularMarketPrice <= 0) {
    return null;
  }

  const timestamps = result.timestamp ?? [];
  const q = result.indicators?.quote?.[0] ?? {};
  const opens = q.open ?? [];
  const highs = q.high ?? [];
  const lows = q.low ?? [];
  const closes = q.close ?? [];
  const volumes = q.volume ?? [];

  const ltp = round2(meta.regularMarketPrice);
  const regStart = meta.currentTradingPeriod?.regular?.start;

  // Find the most recent valid close prior to today's regular session start (for multi-day 5d charts)
  let priorSessionClose: number | undefined;
  if (typeof regStart === 'number') {
    for (let i = timestamps.length - 1; i >= 0; i--) {
      if (timestamps[i] < regStart) {
        const c = closes[i];
        if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
          priorSessionClose = c;
          break;
        }
      }
    }
  }

  let rawPrevClose: number | undefined;
  if (typeof dailyPrevClose === 'number' && Number.isFinite(dailyPrevClose) && dailyPrevClose > 0) {
    rawPrevClose = dailyPrevClose;
  } else if (
    typeof meta.fulldayChange === 'number' &&
    Number.isFinite(meta.fulldayChange) &&
    meta.regularMarketPrice - meta.fulldayChange > 0
  ) {
    rawPrevClose = meta.regularMarketPrice - meta.fulldayChange;
  } else if (typeof meta.previousClose === 'number' && meta.previousClose > 0) {
    rawPrevClose = meta.previousClose;
  } else if (
    typeof meta.regularMarketChangePercent === 'number' &&
    Number.isFinite(meta.regularMarketChangePercent) &&
    1 + meta.regularMarketChangePercent / 100 > 0
  ) {
    rawPrevClose = meta.regularMarketPrice / (1 + meta.regularMarketChangePercent / 100);
  } else if (typeof priorSessionClose === 'number' && priorSessionClose > 0) {
    rawPrevClose = priorSessionClose;
  } else if (typeof meta.chartPreviousClose === 'number' && meta.chartPreviousClose > 0) {
    rawPrevClose = meta.chartPreviousClose;
  } else {
    rawPrevClose = ltp;
  }

  const prevClose = round2(rawPrevClose);
  const change = round2(ltp - prevClose);
  const changePercent = prevClose > 0 ? round2((change / prevClose) * 100) : 0;

  const historyCloses: number[] = [];
  for (let i = 0; i < closes.length; i++) {
    const c = closes[i];
    if (typeof c === 'number' && Number.isFinite(c) && c > 0) {
      historyCloses.push(round2(c));
    }
  }
  if (historyCloses.length > 0 && historyCloses[historyCloses.length - 1] !== ltp) {
    historyCloses.push(ltp);
  }

  const regEnd = meta.currentTradingPeriod?.regular?.end;
  const nowSec = Math.floor(nowMs / 1000);
  const isMarketOpen =
    typeof regStart === 'number' && typeof regEnd === 'number'
      ? nowSec >= regStart && nowSec <= regEnd
      : false;

  // Today's session window starts at regular.start (or last day if unavailable)
  let todayOpen: number | undefined;
  let todayHigh = ltp;
  let todayLow = ltp;
  let pvSum = 0;
  let vSum = 0;

  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    if (typeof regStart === 'number' && ts < regStart) continue;
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    const v = volumes[i];

    if (todayOpen === undefined && typeof o === 'number' && Number.isFinite(o) && o > 0) {
      todayOpen = round2(o);
    }
    if (typeof h === 'number' && Number.isFinite(h) && h > 0) {
      todayHigh = Math.max(todayHigh, h);
    }
    if (typeof l === 'number' && Number.isFinite(l) && l > 0) {
      todayLow = Math.min(todayLow, l);
    }
    if (
      typeof c === 'number' &&
      Number.isFinite(c) &&
      typeof v === 'number' &&
      Number.isFinite(v) &&
      v > 0
    ) {
      const typical =
        typeof h === 'number' && typeof l === 'number' ? (h + l + c) / 3 : c;
      pvSum += typical * v;
      vSum += v;
    }
  }

  const high = round2(
    typeof meta.regularMarketDayHigh === 'number' && meta.regularMarketDayHigh > 0
      ? Math.max(meta.regularMarketDayHigh, ltp)
      : todayHigh,
  );
  const low = round2(
    typeof meta.regularMarketDayLow === 'number' && meta.regularMarketDayLow > 0
      ? Math.min(meta.regularMarketDayLow, ltp)
      : todayLow,
  );
  const open = todayOpen ?? prevClose;
  const volume = instrument.isIndex
    ? 0
    : Math.max(0, Math.round(meta.regularMarketVolume ?? vSum ?? 0));
  const averagePrice =
    vSum > 0
      ? round2(pvSum / vSum)
      : round2((high + low + ltp) / 3);

  const week52High = round2(
    typeof meta.fiftyTwoWeekHigh === 'number' && meta.fiftyTwoWeekHigh > 0
      ? Math.max(meta.fiftyTwoWeekHigh, high)
      : Math.max(high, ltp * 1.15),
  );
  const week52Low = round2(
    typeof meta.fiftyTwoWeekLow === 'number' && meta.fiftyTwoWeekLow > 0
      ? Math.min(meta.fiftyTwoWeekLow, low)
      : Math.min(low, ltp * 0.8),
  );

  return {
    token: instrument.token,
    ltp,
    open,
    high,
    low,
    prevClose,
    change,
    changePercent,
    volume,
    averagePrice,
    week52High,
    week52Low,
    timestamp:
      typeof meta.regularMarketTime === 'number' && meta.regularMarketTime > 0
        ? meta.regularMarketTime * 1000
        : nowMs,
    isMarketOpen,
    historyCloses: historyCloses.slice(-260),
  };
}

export function deriveFuturesSnapshotFromSpot(
  futuresInst: Instrument,
  spotSnapshot: ParsedLiveQuoteSnapshot,
): ParsedLiveQuoteSnapshot {
  const basisFactor = 1 + (futuresInst.futuresBasisBps ?? 25) / 10000;
  const tick = futuresInst.tickSize || 0.05;
  const ltp = roundTick(spotSnapshot.ltp * basisFactor, tick);
  const prevClose = roundTick(spotSnapshot.prevClose * basisFactor, tick);
  const change = round2(ltp - prevClose);
  const changePercent = prevClose > 0 ? round2((change / prevClose) * 100) : 0;

  return {
    token: futuresInst.token,
    ltp,
    open: roundTick(spotSnapshot.open * basisFactor, tick),
    high: roundTick(spotSnapshot.high * basisFactor, tick),
    low: roundTick(spotSnapshot.low * basisFactor, tick),
    prevClose,
    change,
    changePercent,
    volume: spotSnapshot.volume > 0 ? spotSnapshot.volume : 1245800,
    averagePrice: roundTick(spotSnapshot.averagePrice * basisFactor, tick),
    week52High: roundTick(spotSnapshot.week52High * basisFactor, tick),
    week52Low: roundTick(spotSnapshot.week52Low * basisFactor, tick),
    timestamp: spotSnapshot.timestamp,
    isMarketOpen: spotSnapshot.isMarketOpen,
    historyCloses: spotSnapshot.historyCloses.map((c) => roundTick(c * basisFactor, tick)),
  };
}

export interface YahooSearchQuote {
  symbol?: string;
  shortname?: string;
  longname?: string;
  exchange?: string;
  quoteType?: string;
  sector?: string;
  sectorDisp?: string;
}

export interface YahooSearchResponse {
  quotes?: YahooSearchQuote[];
}

/**
 * Generates a deterministic numeric token in [70_000_000, 89_999_999] for dynamically discovered NSE/BSE stocks.
 */
export function hashDynamicInstrumentToken(exchange: 'NSE' | 'BSE', symbol: string): number {
  const key = `${exchange}:${symbol.toUpperCase()}`;
  let hash = 2166136261;
  for (let i = 0; i < key.length; i++) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const unsigned = hash >>> 0;
  return 70_000_000 + (unsigned % 20_000_000);
}

/**
 * Converts Yahoo Finance search results into Indian NSE/BSE Instrument entries.
 */
export function parseYahooSearchQuotes(payload: YahooSearchResponse): Instrument[] {
  const rawQuotes = payload?.quotes;
  if (!Array.isArray(rawQuotes)) return [];

  const seen = new Set<string>();
  const results: Instrument[] = [];

  for (const item of rawQuotes) {
    const yahooSym = typeof item.symbol === 'string' ? item.symbol.trim().toUpperCase() : '';
    if (!yahooSym) continue;
    const isNse = yahooSym.endsWith('.NS');
    const isBse = yahooSym.endsWith('.BO');
    if (!isNse && !isBse) continue;

    const qt = (item.quoteType ?? '').toUpperCase();
    if (qt && qt !== 'EQUITY' && qt !== 'ETF' && qt !== 'MUTUALFUND') continue;

    const exchange: 'NSE' | 'BSE' = isNse ? 'NSE' : 'BSE';
    const cleanSymbol = yahooSym.slice(0, -3);
    if (!cleanSymbol || cleanSymbol.length > 24) continue;

    const dedupeKey = `${exchange}:${cleanSymbol}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    const displayName = (item.longname || item.shortname || cleanSymbol).trim();
    const sector = (item.sectorDisp || item.sector || (qt === 'ETF' ? 'ETF' : 'Equity')).trim();

    results.push({
      token: hashDynamicInstrumentToken(exchange, cleanSymbol),
      symbol: cleanSymbol,
      name: exchange === 'BSE' && !displayName.includes('(BSE)') ? `${displayName} (BSE)` : displayName,
      exchange,
      lotSize: 1,
      tickSize: 0.05,
      basePrice: 100,
      sector,
      instrumentType: 'EQ',
      underlying: cleanSymbol,
      yahooSymbol: yahooSym,
    });
  }

  return results;
}

/**
 * Angel One SmartAPI live price feed (WebSocket 2.0, "smart-stream").
 *
 * Turned on only when all four env vars are set:
 *   ANGEL_CLIENT_ID    Angel One client code (login ID)
 *   ANGEL_PIN          login PIN
 *   ANGEL_API_KEY      SmartAPI app key ("Market Feeds" app)
 *   ANGEL_TOTP_SECRET  base32 secret shown under the authenticator QR code
 * Without them the app keeps using Yahoo polling as before.
 */
import crypto from 'node:crypto';
import os from 'node:os';
import { WebSocket } from 'ws';
import type { Instrument } from '../shared/types.ts';

const API_ROOT = 'https://apiconnect.angelone.in';
const LOGIN_PATH = '/rest/auth/angelbroking/user/v1/loginByPassword';
const STREAM_URL = 'wss://smartapisocket.angelone.in/smart-stream';
const SCRIP_MASTER_URL =
  'https://margincalculator.angelone.in/OpenAPI_File/files/OpenAPIScripMaster.json';

export const EXCHANGE_NSE_CM = 1;
export const EXCHANGE_BSE_CM = 3;
export const EXCHANGE_NSE_FO = 2;
export const EXCHANGE_BSE_FO = 4;
const MODE_SNAP_QUOTE = 3;
const MAX_SUBSCRIBED_TOKENS = 1000;

export interface AngelCredentials {
  clientId: string;
  pin: string;
  apiKey: string;
  totpSecret: string;
}

export function readAngelCredentials(env = process.env): AngelCredentials | null {
  const clientId = env.ANGEL_CLIENT_ID?.trim();
  const pin = env.ANGEL_PIN?.trim();
  const apiKey = env.ANGEL_API_KEY?.trim();
  const totpSecret = env.ANGEL_TOTP_SECRET?.replace(/\s+/g, '');
  if (!clientId || !pin || !apiKey || !totpSecret) return null;
  return { clientId, pin, apiKey, totpSecret };
}

// ---------- TOTP (RFC 6238, SHA-1, 6 digits, 30 s) ----------

export function base32Decode(input: string): Buffer {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
  const clean = input.toUpperCase().replace(/=+$/g, '').replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of clean) {
    value = (value << 5) | alphabet.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotp(secret: string, now = Date.now(), stepSeconds = 30, digits = 6): string {
  const counter = Math.floor(now / 1000 / stepSeconds);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac('sha1', base32Decode(secret)).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      (hmac[offset + 1] << 16) |
      (hmac[offset + 2] << 8) |
      hmac[offset + 3]) %
    10 ** digits;
  return String(code).padStart(digits, '0');
}

// ---------- Binary tick parsing ----------

export interface AngelTick {
  exchangeType: number;
  token: string;
  exchangeTimestamp: number;
  ltp: number;
  lastQty?: number;
  averagePrice?: number;
  volume?: number;
  open?: number;
  high?: number;
  low?: number;
  prevClose?: number;
  upperCircuit?: number;
  lowerCircuit?: number;
  week52High?: number;
  week52Low?: number;
}

/** Parses one smart-stream binary packet (little-endian). Prices arrive in paise. */
export function parseAngelTick(buf: Buffer): AngelTick | null {
  if (buf.length < 51) return null;
  const mode = buf.readUInt8(0);
  const exchangeType = buf.readUInt8(1);
  const tokenRaw = buf.subarray(2, 27);
  const nul = tokenRaw.indexOf(0);
  const token = tokenRaw.subarray(0, nul === -1 ? tokenRaw.length : nul).toString('utf8');
  const i64 = (at: number) => Number(buf.readBigInt64LE(at));
  const price = (at: number) => i64(at) / 100;
  const tick: AngelTick = {
    exchangeType,
    token,
    exchangeTimestamp: i64(35),
    ltp: price(43),
  };
  if (mode >= 2 && buf.length >= 123) {
    tick.lastQty = i64(51);
    tick.averagePrice = price(59);
    tick.volume = i64(67);
    tick.open = price(91);
    tick.high = price(99);
    tick.low = price(107);
    tick.prevClose = price(115);
  }
  if (mode === MODE_SNAP_QUOTE && buf.length >= 379) {
    tick.upperCircuit = price(347);
    tick.lowerCircuit = price(355);
    tick.week52High = price(363);
    tick.week52Low = price(371);
  }
  return tick;
}

// ---------- Instrument mapping ----------

/** Fixed Angel One index tokens, keyed by our Yahoo symbol. */
const INDEX_TOKENS: Record<string, { exchangeType: number; token: string }> = {
  '^NSEI': { exchangeType: EXCHANGE_NSE_CM, token: '99926000' },
  '^NSEBANK': { exchangeType: EXCHANGE_NSE_CM, token: '99926009' },
  '^BSESN': { exchangeType: EXCHANGE_BSE_CM, token: '99919000' },
};

const NSE_SERIES_PRIORITY = ['EQ', 'BE', 'BZ', 'SM', 'ST'];

export interface DerivContract {
  token: string;
  kind: 'FUT' | 'CE' | 'PE';
  expiryMs: number; // 00:00 UTC of the expiry date
  strike: number; // rupees; 0 for futures
  lotSize: number;
  tickSize: number; // rupees
}

export interface ScripMaster {
  nse: Map<string, string>; // trading symbol (no series) -> token
  bse: Map<string, string>;
  /** "NFO|NIFTY" / "BFO|SENSEX" -> futures and options contracts */
  derivs: Map<string, DerivContract[]>;
}

export function emptyScripMaster(): ScripMaster {
  return { nse: new Map(), bse: new Map(), derivs: new Map() };
}

interface ScripRow {
  lotsize?: string;
  tick_size?: string;
  token?: string;
  symbol?: string;
  name?: string;
  expiry?: string;
  strike?: string;
  exch_seg?: string;
  instrumenttype?: string;
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

/** "29DEC2026" -> Date.UTC(2026, 11, 29) */
export function parseAngelExpiry(text: string | undefined): number | null {
  const m = /^(\d{1,2})([A-Z]{3})(\d{4})$/.exec((text ?? '').trim().toUpperCase());
  if (!m) return null;
  const month = MONTHS.indexOf(m[2]);
  if (month === -1) return null;
  return Date.UTC(Number(m[3]), month, Number(m[1]));
}

const DERIV_TYPES = new Set(['FUTIDX', 'FUTSTK', 'OPTIDX', 'OPTSTK']);

/**
 * Adds one scrip-master row to the lookup: NSE/BSE cash equities and ETFs, plus
 * NFO/BFO futures and options of the underlyings in wantedDerivNames.
 */
export function addScripRow(
  master: ScripMaster,
  row: ScripRow,
  nseRank: Map<string, number>,
  wantedDerivNames?: Set<string>,
) {
  if (!row.token || !row.symbol) return;
  if (row.instrumenttype) {
    if (
      (row.exch_seg !== 'NFO' && row.exch_seg !== 'BFO') ||
      !DERIV_TYPES.has(row.instrumenttype) ||
      !row.name ||
      (wantedDerivNames !== undefined && !wantedDerivNames.has(row.name))
    ) {
      return;
    }
    const expiryMs = parseAngelExpiry(row.expiry);
    if (expiryMs === null) return;
    const isFut = row.instrumenttype.startsWith('FUT');
    const side = row.symbol.slice(-2);
    if (!isFut && side !== 'CE' && side !== 'PE') return;
    const key = `${row.exch_seg}|${row.name}`;
    const list = master.derivs.get(key) ?? [];
    list.push({
      token: row.token,
      kind: isFut ? 'FUT' : (side as 'CE' | 'PE'),
      expiryMs,
      strike: isFut ? 0 : Math.round(Number(row.strike) || 0) / 100,
      lotSize: Math.max(1, Math.round(Number(row.lotsize) || 1)),
      tickSize: Number(row.tick_size) > 0 ? Number(row.tick_size) / 100 : 0.05,
    });
    master.derivs.set(key, list);
    return;
  }
  if (row.exch_seg === 'NSE') {
    const dash = row.symbol.lastIndexOf('-');
    const base = dash > 0 ? row.symbol.slice(0, dash) : row.symbol;
    const series = dash > 0 ? row.symbol.slice(dash + 1) : 'EQ';
    const rank = NSE_SERIES_PRIORITY.indexOf(series);
    if (rank === -1) return;
    const prevRank = nseRank.get(base);
    if (prevRank === undefined || rank < prevRank) {
      master.nse.set(base, row.token);
      nseRank.set(base, rank);
    }
  } else if (row.exch_seg === 'BSE') {
    if (!master.bse.has(row.symbol)) master.bse.set(row.symbol, row.token);
  }
}

/**
 * Streams the (~40 MB) scrip master and keeps only NSE/BSE cash symbols, so the
 * whole file is never held in memory at once.
 */
export async function loadScripMaster(
  wantedDerivNames?: Set<string>,
  timeoutMs = 90_000,
): Promise<ScripMaster> {
  const master = emptyScripMaster();
  const nseRank = new Map<string, number>();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(SCRIP_MASTER_URL, { signal: controller.signal });
    if (!res.ok || !res.body) throw new Error(`scrip master HTTP ${res.status}`);
    const decoder = new TextDecoder();
    let pending = '';
    for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
      pending += decoder.decode(chunk, { stream: true });
      let start = pending.indexOf('{');
      while (start !== -1) {
        const end = pending.indexOf('}', start);
        if (end === -1) break;
        try {
          addScripRow(
            master,
            JSON.parse(pending.slice(start, end + 1)) as ScripRow,
            nseRank,
            wantedDerivNames,
          );
        } catch {
          // skip malformed row
        }
        start = pending.indexOf('{', end + 1);
      }
      pending = start === -1 ? '' : pending.slice(start);
    }
  } finally {
    clearTimeout(timer);
  }
  return master;
}

export interface AngelTokenRef {
  exchangeType: number;
  token: string;
  /** Real expiry of a futures/options contract (00:00 UTC of that date). */
  expiryMs?: number;
}

/** Our futures/options underlying names -> Angel scrip-master names. */
const DERIV_NAME_ALIASES: Record<string, string> = {};

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Picks the real contract for one of our futures/options. Our contracts carry a
 * month label ("24 DEC"); this takes the soonest unexpired listing in that month,
 * on the same day if it is listed, else that month's last (monthly) expiry.
 */
export function resolveDerivativeContract(
  inst: Instrument,
  master: ScripMaster,
  now = Date.now(),
): AngelTokenRef | null {
  const kind = inst.instrumentType;
  if (kind !== 'FUT' && kind !== 'CE' && kind !== 'PE') return null;
  if (inst.exchange !== 'NFO' && inst.exchange !== 'BFO') return null;
  const underlying = inst.underlying;
  if (!underlying) return null;
  const label = /^(\d{1,2})\s+([A-Z]{3})$/i.exec((inst.expiry ?? '').trim());
  const monthFromSymbol = /\b([A-Z]{3})\b(?=\s+FUT$)/.exec(inst.symbol)?.[1];
  const monthName = (label?.[2] ?? monthFromSymbol ?? '').toUpperCase();
  const month = MONTHS.indexOf(monthName);
  if (month === -1) return null;
  const day = label ? Number(label[1]) : null;

  const name = DERIV_NAME_ALIASES[underlying] ?? underlying;
  const list = master.derivs.get(`${inst.exchange}|${name}`);
  if (!list) return null;
  const todayIst = Math.floor((now + IST_OFFSET_MS) / DAY_MS) * DAY_MS;
  const candidates = list.filter(
    (c) =>
      c.kind === kind &&
      c.expiryMs >= todayIst &&
      new Date(c.expiryMs).getUTCMonth() === month &&
      (kind === 'FUT' || Math.abs(c.strike - (inst.strike ?? -1)) < 0.001),
  );
  if (candidates.length === 0) return null;
  const firstYear = Math.min(...candidates.map((c) => new Date(c.expiryMs).getUTCFullYear()));
  const sameYear = candidates.filter((c) => new Date(c.expiryMs).getUTCFullYear() === firstYear);
  const chosen =
    sameYear.find((c) => day !== null && new Date(c.expiryMs).getUTCDate() === day) ??
    sameYear.reduce((a, b) => (b.expiryMs > a.expiryMs ? b : a));
  return {
    exchangeType: inst.exchange === 'NFO' ? EXCHANGE_NSE_FO : EXCHANGE_BSE_FO,
    token: chosen.token,
    expiryMs: chosen.expiryMs,
  };
}

export function resolveAngelToken(
  inst: Instrument,
  master: ScripMaster | null,
  now = Date.now(),
): AngelTokenRef | null {
  if (inst.angelToken && (inst.exchange === 'NFO' || inst.exchange === 'BFO')) {
    return {
      exchangeType: inst.exchange === 'NFO' ? EXCHANGE_NSE_FO : EXCHANGE_BSE_FO,
      token: inst.angelToken,
    };
  }
  if (inst.instrumentType === 'FUT' || inst.instrumentType === 'CE' || inst.instrumentType === 'PE') {
    return master ? resolveDerivativeContract(inst, master, now) : null;
  }
  const ys = inst.yahooSymbol;
  if (!ys) return null;
  if (INDEX_TOKENS[ys]) return INDEX_TOKENS[ys];
  if (!master) return null;
  if (ys.endsWith('.NS')) {
    const token = master.nse.get(ys.slice(0, -3));
    return token ? { exchangeType: EXCHANGE_NSE_CM, token } : null;
  }
  if (ys.endsWith('.BO')) {
    const token = master.bse.get(ys.slice(0, -3));
    return token ? { exchangeType: EXCHANGE_BSE_CM, token } : null;
  }
  return null;
}

// ---------- Session + stream ----------

interface AngelSession {
  jwtToken: string;
  feedToken: string;
  loggedInAt: number;
}

function localIp(): string {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) {
      if (ni.family === 'IPv4' && !ni.internal) return ni.address;
    }
  }
  return '127.0.0.1';
}

function macAddress(): string {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const ni of list ?? []) {
      if (!ni.internal && ni.mac && ni.mac !== '00:00:00:00:00:00') return ni.mac;
    }
  }
  return '00:00:00:00:00:00';
}

export async function angelLogin(creds: AngelCredentials): Promise<AngelSession> {
  const res = await fetch(API_ROOT + LOGIN_PATH, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'X-UserType': 'USER',
      'X-SourceID': 'WEB',
      'X-ClientLocalIP': localIp(),
      'X-ClientPublicIP': localIp(),
      'X-MACAddress': macAddress(),
      'X-PrivateKey': creds.apiKey,
    },
    body: JSON.stringify({
      clientcode: creds.clientId,
      password: creds.pin,
      totp: generateTotp(creds.totpSecret),
    }),
  });
  const json = (await res.json().catch(() => null)) as {
    status?: boolean;
    message?: string;
    errorcode?: string;
    data?: { jwtToken?: string; feedToken?: string };
  } | null;
  if (!json?.status || !json.data?.jwtToken || !json.data.feedToken) {
    throw new Error(
      `Angel One login failed: ${json?.message ?? `HTTP ${res.status}`}${
        json?.errorcode ? ` (${json.errorcode})` : ''
      }`,
    );
  }
  return {
    jwtToken: json.data.jwtToken,
    feedToken: json.data.feedToken,
    loggedInAt: Date.now(),
  };
}

export interface AngelFeedStatus {
  enabled: boolean;
  connected: boolean;
  subscribed: number;
  lastTickAt: number | null;
  lastError: string | null;
}

const SESSION_MAX_AGE_MS = 6 * 60 * 60 * 1000;

/**
 * Keeps one smart-stream connection open, logs in again when the session is
 * old or the socket drops, and reports each tick with our instrument token.
 */
export class AngelOneFeed {
  private session: AngelSession | null = null;
  private master: ScripMaster | null = null;
  private masterLoadedAt = 0;
  private ws: WebSocket | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private backoffMs = 2000;
  private stopped = false;
  /** "exchangeType|angelToken" -> our instrument tokens (two of ours can share a contract) */
  private toOurTokens = new Map<string, Set<number>>();
  private subscribedKeys = new Set<string>();
  private unmapped = new Set<number>();
  private lastTickAt: number | null = null;
  private lastError: string | null = null;

  constructor(
    private creds: AngelCredentials,
    private getWantedInstruments: () => Instrument[],
    private onTick: (ourToken: number, tick: AngelTick) => void,
    private log: (msg: string) => void = (m) => console.log(`[angel] ${m}`),
  ) {}

  status(): AngelFeedStatus {
    return {
      enabled: true,
      connected: this.ws?.readyState === WebSocket.OPEN,
      subscribed: this.subscribedKeys.size,
      lastTickAt: this.lastTickAt,
      lastError: this.lastError,
    };
  }

  /** True when a stream tick arrived recently, so Yahoo should not overwrite prices. */
  isStreaming(withinMs = 60_000): boolean {
    return this.lastTickAt !== null && Date.now() - this.lastTickAt < withinMs;
  }

  async start() {
    this.stopped = false;
    void this.refreshMaster();
    await this.connect();
  }

  stop() {
    this.stopped = true;
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.ws?.close();
    this.ws = null;
  }

  private async refreshMaster() {
    try {
      this.master = await loadScripMaster();
      this.masterLoadedAt = Date.now();
      this.unmapped.clear();
      let derivCount = 0;
      for (const list of this.master.derivs.values()) derivCount += list.length;
      this.log(
        `scrip master loaded: ${this.master.nse.size} NSE, ${this.master.bse.size} BSE, ${derivCount} F&O contracts`,
      );
      this.syncSubscriptions();
    } catch (err) {
      this.log(`scrip master load failed, indices only for now: ${(err as Error).message}`);
    }
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const delay = this.backoffMs;
    this.backoffMs = Math.min(this.backoffMs * 2, 60_000);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connect();
    }, delay);
  }

  private async connect() {
    if (this.stopped) return;
    try {
      if (!this.session || Date.now() - this.session.loggedInAt > SESSION_MAX_AGE_MS) {
        this.session = await angelLogin(this.creds);
        this.log('logged in');
      }
    } catch (err) {
      const msg = (err as Error).message;
      this.lastError = msg.startsWith('Angel One') ? msg : `Angel One login request failed: ${msg}`;
      this.log(this.lastError);
      this.session = null;
      this.scheduleReconnect();
      return;
    }

    const session = this.session;
    const ws = new WebSocket(STREAM_URL, {
      headers: {
        Authorization: session.jwtToken.startsWith('Bearer ')
          ? session.jwtToken
          : `Bearer ${session.jwtToken}`,
        'x-api-key': this.creds.apiKey,
        'x-client-code': this.creds.clientId,
        'x-feed-token': session.feedToken,
      },
    });
    this.ws = ws;
    this.subscribedKeys.clear();

    ws.on('open', () => {
      this.log('stream connected');
      this.backoffMs = 2000;
      this.lastError = null;
      this.heartbeat = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) ws.send('ping');
      }, 25_000);
      this.syncSubscriptions();
    });

    ws.on('message', (data, isBinary) => {
      if (!isBinary) return; // "pong" or JSON errors
      const buf = Buffer.isBuffer(data)
        ? data
        : Array.isArray(data)
          ? Buffer.concat(data)
          : Buffer.from(data as ArrayBuffer);
      const tick = parseAngelTick(buf);
      if (!tick || tick.ltp <= 0) return;
      const ours = this.toOurTokens.get(`${tick.exchangeType}|${tick.token}`);
      if (!ours) return;
      this.lastTickAt = Date.now();
      for (const token of ours) this.onTick(token, tick);
    });

    ws.on('unexpected-response', (_req, res) => {
      this.lastError = `stream refused: HTTP ${res.statusCode}`;
      this.log(this.lastError);
      // A 401/403 usually means the session expired: log in again next time.
      if (res.statusCode === 401 || res.statusCode === 403) this.session = null;
    });

    ws.on('error', (err) => {
      this.lastError = `stream error: ${err.message}`;
      this.log(this.lastError);
    });

    ws.on('close', () => {
      if (this.heartbeat) clearInterval(this.heartbeat);
      this.heartbeat = null;
      if (this.ws === ws) this.ws = null;
      this.subscribedKeys.clear();
      if (!this.stopped) {
        this.log('stream closed, reconnecting');
        this.scheduleReconnect();
      }
    });
  }

  getMaster(): ScripMaster | null {
    return this.master;
  }

  /** Subscribes any wanted instruments not yet on the stream. Call it periodically. */
  syncSubscriptions() {
    if (this.master && Date.now() - this.masterLoadedAt > 24 * 60 * 60 * 1000) {
      this.masterLoadedAt = Date.now();
      void this.refreshMaster();
    }
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;

    const byExchange = new Map<number, string[]>();
    for (const inst of this.getWantedInstruments()) {
      if (this.subscribedKeys.size >= MAX_SUBSCRIBED_TOKENS) break;
      if (this.unmapped.has(inst.token)) continue;
      const ref = resolveAngelToken(inst, this.master);
      if (!ref) {
        if (this.master) this.unmapped.add(inst.token);
        continue;
      }
      if (ref.expiryMs !== undefined) {
        // Show the real contract's expiry date and days left.
        const d = new Date(ref.expiryMs);
        inst.expiry = `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
        const todayIst = Math.floor((Date.now() + IST_OFFSET_MS) / DAY_MS) * DAY_MS;
        inst.daysToExpiry = Math.max(0, Math.round((ref.expiryMs - todayIst) / DAY_MS));
      }
      const key = `${ref.exchangeType}|${ref.token}`;
      const owners = this.toOurTokens.get(key) ?? new Set<number>();
      owners.add(inst.token);
      this.toOurTokens.set(key, owners);
      if (this.subscribedKeys.has(key)) continue;
      this.subscribedKeys.add(key);
      const list = byExchange.get(ref.exchangeType) ?? [];
      list.push(ref.token);
      byExchange.set(ref.exchangeType, list);
    }
    if (byExchange.size === 0) return;

    ws.send(
      JSON.stringify({
        correlationID: crypto.randomBytes(5).toString('hex'),
        action: 1,
        params: {
          mode: MODE_SNAP_QUOTE,
          tokenList: Array.from(byExchange.entries()).map(([exchangeType, tokens]) => ({
            exchangeType,
            tokens,
          })),
        },
      }),
    );
  }
}

// ---------- F&O contract search (Kite-style) ----------

export interface DerivSearchHit {
  exchange: 'NFO' | 'BFO';
  name: string;
  contract: DerivContract;
}

const MONTH_ALIASES = MONTHS.map((m) => m.toLowerCase());

/** "nifty22dec" -> ["nifty", "22", "dec"] */
export function tokenizeDerivQuery(query: string): string[] {
  return query
    .toLowerCase()
    .replace(/([a-z])(\d)/g, '$1 $2')
    .replace(/(\d)([a-z])/g, '$1 $2')
    .split(/[\s,]+/)
    .filter(Boolean);
}

/** True when a query names a contract detail (a number, month, CE/PE/FUT), not just a name. */
export function looksLikeDerivativeQuery(query: string): boolean {
  const toks = tokenizeDerivQuery(query);
  if (toks.length < 2) return false;
  return toks.slice(1).some(
    (t) =>
      /^\d+$/.test(t) ||
      ['ce', 'pe', 'fut', 'call', 'put', 'opt', 'nfo', 'bfo'].includes(t) ||
      (t.length >= 2 && MONTH_ALIASES.some((m) => m.startsWith(t))),
  );
}

/**
 * Searches every listed NFO/BFO future and option, the way Kite does:
 * first word = underlying prefix; numbers = strike prefix or expiry day;
 * words = month prefix, CE/PE/FUT, NFO/BFO.
 */
export function searchDerivativeContracts(
  master: ScripMaster,
  query: string,
  options: { limit?: number; now?: number; spotFor?: (name: string) => number | undefined } = {},
): DerivSearchHit[] {
  const limit = options.limit ?? 50;
  const now = options.now ?? Date.now();
  // Keep a name with digits (NIFTYNXT50) whole; otherwise split "nifty22dec".
  const words = query.toLowerCase().split(/[\s,]+/).filter(Boolean);
  if (words.length === 0) return [];
  const firstWord = words[0].toUpperCase();
  let nameIsWhole = false;
  for (const key of master.derivs.keys()) {
    if (key.slice(key.indexOf('|') + 1).startsWith(firstWord)) {
      nameIsWhole = true;
      break;
    }
  }
  const toks = nameIsWhole
    ? [words[0], ...tokenizeDerivQuery(words.slice(1).join(' '))]
    : tokenizeDerivQuery(query);
  if (toks.length === 0 || /^\d/.test(toks[0])) return [];
  const under = toks[0].toUpperCase();
  const rest = toks.slice(1);

  let kind: DerivContract['kind'] | 'OPT' | null = null;
  let exchange: 'NFO' | 'BFO' | null = null;
  const months: number[] = [];
  const numbers: string[] = [];
  for (const t of rest) {
    if (t === 'ce' || t === 'call') kind = 'CE';
    else if (t === 'pe' || t === 'put') kind = 'PE';
    else if (t === 'fut') kind = 'FUT';
    else if (t === 'opt') kind = 'OPT';
    else if (t === 'nfo' || t === 'bfo') exchange = t.toUpperCase() as 'NFO' | 'BFO';
    else if (/^\d+$/.test(t)) numbers.push(t);
    else {
      const m = MONTH_ALIASES.findIndex((mm) => mm.startsWith(t));
      if (m === -1 || t.length < 2) return [];
      months.push(m);
    }
  }

  const todayIst = Math.floor((now + IST_OFFSET_MS) / DAY_MS) * DAY_MS;
  const hits: Array<DerivSearchHit & { rank: number }> = [];
  for (const [key, list] of master.derivs) {
    const sep = key.indexOf('|');
    const exch = key.slice(0, sep) as 'NFO' | 'BFO';
    const name = key.slice(sep + 1);
    if (exchange && exch !== exchange) continue;
    if (!name.startsWith(under)) continue;
    const exact = name === under;
    const spot = options.spotFor?.(name);
    for (const c of list) {
      if (c.expiryMs < todayIst) continue;
      if (kind === 'OPT' ? c.kind === 'FUT' : kind && c.kind !== kind) continue;
      const d = new Date(c.expiryMs);
      if (months.length && !months.includes(d.getUTCMonth())) continue;
      const strikeStr = c.kind === 'FUT' ? '' : String(c.strike);
      const day = String(d.getUTCDate());
      let ok = true;
      let viaDate = false;
      for (const n of numbers) {
        if (strikeStr.startsWith(n)) continue;
        if (day === n || String(d.getUTCFullYear()).endsWith(n)) {
          viaDate = true;
          continue;
        }
        ok = false;
        break;
      }
      if (!ok) continue;
      const strikeGap =
        c.kind === 'FUT' ? 0 : spot ? Math.abs(c.strike - spot) / spot : c.strike / 1e6;
      const rank =
        (exact ? 0 : 1e9) +
        // Like Kite, a number reads as a strike first and an expiry day second.
        (viaDate ? 5e8 : 0) +
        (c.expiryMs - todayIst) / DAY_MS * 1e3 +
        (c.kind === 'FUT' ? 0 : 1 + Math.min(strikeGap, 0.99) * 100) +
        (c.kind === 'PE' ? 0.001 : 0);
      hits.push({ exchange: exch, name, contract: c, rank });
    }
  }
  hits.sort((a, b) => a.rank - b.rank);
  return hits.slice(0, limit).map(({ rank: _rank, ...h }) => h);
}

/** Whether a contract is the last (monthly) expiry of its month for that underlying. */
export function isMonthlyExpiry(master: ScripMaster, hit: DerivSearchHit): boolean {
  const list = master.derivs.get(`${hit.exchange}|${hit.name}`) ?? [];
  const d = new Date(hit.contract.expiryMs);
  for (const c of list) {
    const cd = new Date(c.expiryMs);
    if (
      cd.getUTCFullYear() === d.getUTCFullYear() &&
      cd.getUTCMonth() === d.getUTCMonth() &&
      c.expiryMs > hit.contract.expiryMs
    ) {
      return false;
    }
  }
  return true;
}

/** Builds our Instrument for a listed contract, named the way Kite names it. */
export function buildDerivativeInstrument(
  master: ScripMaster,
  hit: DerivSearchHit,
  spotInst: Instrument | undefined,
  now = Date.now(),
): Instrument {
  const c = hit.contract;
  const d = new Date(c.expiryMs);
  const mon = MONTHS[d.getUTCMonth()];
  const day = d.getUTCDate();
  const monthly = isMonthlyExpiry(master, hit);
  const todayIst = Math.floor((now + IST_OFFSET_MS) / DAY_MS) * DAY_MS;
  const dte = Math.max(0, Math.round((c.expiryMs - todayIst) / DAY_MS));
  const strikeText = Number.isInteger(c.strike) ? String(c.strike) : c.strike.toFixed(2);
  const symbol =
    c.kind === 'FUT'
      ? `${hit.name} ${mon} FUT`
      : monthly
        ? `${hit.name} ${mon} ${strikeText} ${c.kind}`
        : `${hit.name} ${day} ${mon} ${strikeText} ${c.kind}`;
  const base = hit.exchange === 'NFO' ? 200_000_000 : 300_000_000;
  const numericToken = Number(c.token);
  const display = spotInst?.name ?? hit.name;
  return {
    token: base + (Number.isFinite(numericToken) ? numericToken % 100_000_000 : 0),
    symbol,
    name:
      c.kind === 'FUT'
        ? `${display} ${day} ${mon} Futures`
        : `${display} ${day} ${mon} ${strikeText} ${c.kind === 'CE' ? 'Call' : 'Put'}`,
    exchange: hit.exchange,
    lotSize: c.lotSize,
    tickSize: c.tickSize,
    basePrice: c.kind === 'FUT' ? (spotInst?.basePrice ?? 100) : Math.max(c.tickSize, 1),
    sector: c.kind === 'FUT' ? 'Derivatives' : 'Options',
    instrumentType: c.kind,
    underlying: hit.name,
    expiry: `${day} ${mon}`,
    daysToExpiry: dte,
    ...(c.kind === 'FUT' ? {} : { strike: c.strike, optionIv: 0.15 }),
    ...(spotInst ? { derivedFromToken: spotInst.token } : {}),
    angelToken: c.token,
  };
}

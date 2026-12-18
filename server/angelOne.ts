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

export interface ScripMaster {
  nse: Map<string, string>; // trading symbol (no series) -> token
  bse: Map<string, string>;
}

interface ScripRow {
  token?: string;
  symbol?: string;
  exch_seg?: string;
  instrumenttype?: string;
}

/** Adds one scrip-master row to the lookup, keeping only cash-market equities/ETFs. */
export function addScripRow(master: ScripMaster, row: ScripRow, nseRank: Map<string, number>) {
  if (!row.token || !row.symbol || row.instrumenttype) return;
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
export async function loadScripMaster(timeoutMs = 60_000): Promise<ScripMaster> {
  const master: ScripMaster = { nse: new Map(), bse: new Map() };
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
          addScripRow(master, JSON.parse(pending.slice(start, end + 1)) as ScripRow, nseRank);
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

export function resolveAngelToken(
  inst: Instrument,
  master: ScripMaster | null,
): { exchangeType: number; token: string } | null {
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
  /** "exchangeType|angelToken" -> our instrument token */
  private toOurToken = new Map<string, number>();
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
      this.log(`scrip master loaded: ${this.master.nse.size} NSE, ${this.master.bse.size} BSE`);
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
      const ours = this.toOurToken.get(`${tick.exchangeType}|${tick.token}`);
      if (ours === undefined) return;
      this.lastTickAt = Date.now();
      this.onTick(ours, tick);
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
      const key = `${ref.exchangeType}|${ref.token}`;
      this.toOurToken.set(key, inst.token);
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

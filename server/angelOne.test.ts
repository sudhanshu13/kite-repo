import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addScripRow,
  base32Decode,
  generateTotp,
  parseAngelTick,
  readAngelCredentials,
  resolveAngelToken,
  type ScripMaster,
} from './angelOne.ts';
import { INSTRUMENT_MAP, NIFTY_TOKEN, SENSEX_TOKEN } from './instruments.ts';
import { MarketEngine, isIndianMarketHours } from './marketEngine.ts';

test('TOTP matches the RFC 6238 SHA-1 test vectors', () => {
  // RFC 6238 secret "12345678901234567890" in base32, 8 digits.
  const secret = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
  assert.equal(base32Decode(secret).toString(), '12345678901234567890');
  assert.equal(generateTotp(secret, 59_000, 30, 8), '94287082');
  assert.equal(generateTotp(secret, 1111111109_000, 30, 8), '07081804');
  assert.equal(generateTotp(secret, 20000000000_000, 30, 8), '65353130');
  assert.equal(generateTotp(secret, 59_000).length, 6);
});

test('credentials need all four env vars', () => {
  assert.equal(readAngelCredentials({ ANGEL_CLIENT_ID: 'A1' }), null);
  assert.deepEqual(
    readAngelCredentials({
      ANGEL_CLIENT_ID: 'A1',
      ANGEL_PIN: '1234',
      ANGEL_API_KEY: 'key',
      ANGEL_TOTP_SECRET: 'ABCD EFGH',
    }),
    { clientId: 'A1', pin: '1234', apiKey: 'key', totpSecret: 'ABCDEFGH' },
  );
});

function buildPacket(mode: number, token: string, paise: Record<number, number>): Buffer {
  const buf = Buffer.alloc(mode === 3 ? 379 : mode === 2 ? 123 : 51);
  buf.writeUInt8(mode, 0);
  buf.writeUInt8(1, 1);
  buf.write(token, 2, 'utf8');
  buf.writeBigInt64LE(1766037600000n, 35);
  for (const [offset, value] of Object.entries(paise)) {
    buf.writeBigInt64LE(BigInt(value), Number(offset));
  }
  return buf;
}

test('parses snap-quote packets (prices in paise)', () => {
  const tick = parseAngelTick(
    buildPacket(3, '2885', {
      43: 152345,
      51: 10,
      59: 151990,
      67: 4_200_000,
      91: 150000,
      99: 153000,
      107: 149500,
      115: 150500,
      347: 165550,
      355: 135450,
      363: 160800,
      371: 120000,
    }),
  )!;
  assert.equal(tick.token, '2885');
  assert.equal(tick.exchangeType, 1);
  assert.equal(tick.exchangeTimestamp, 1766037600000);
  assert.equal(tick.ltp, 1523.45);
  assert.equal(tick.volume, 4_200_000);
  assert.equal(tick.open, 1500);
  assert.equal(tick.high, 1530);
  assert.equal(tick.low, 1495);
  assert.equal(tick.prevClose, 1505);
  assert.equal(tick.upperCircuit, 1655.5);
  assert.equal(tick.week52Low, 1200);
});

test('parses LTP-only packets and rejects short ones', () => {
  const tick = parseAngelTick(buildPacket(1, '99926000', { 43: 2_612_345 }))!;
  assert.equal(tick.ltp, 26123.45);
  assert.equal(tick.prevClose, undefined);
  assert.equal(parseAngelTick(Buffer.alloc(20)), null);
});

test('maps indices and NSE/BSE equities to Angel tokens', () => {
  const master: ScripMaster = { nse: new Map(), bse: new Map() };
  const rank = new Map<string, number>();
  addScripRow(master, { token: '9999', symbol: 'RELIANCE-BE', exch_seg: 'NSE', instrumenttype: '' }, rank);
  addScripRow(master, { token: '2885', symbol: 'RELIANCE-EQ', exch_seg: 'NSE', instrumenttype: '' }, rank);
  addScripRow(master, { token: '500325', symbol: 'RELIANCE', exch_seg: 'BSE', instrumenttype: '' }, rank);
  addScripRow(master, { token: '1', symbol: 'RELIANCE25DECFUT', exch_seg: 'NFO', instrumenttype: 'FUTSTK' }, rank);
  addScripRow(master, { token: '2', symbol: 'Nifty 50', exch_seg: 'NSE', instrumenttype: 'AMXIDX' }, rank);

  assert.deepEqual(resolveAngelToken(INSTRUMENT_MAP.get(NIFTY_TOKEN)!, null), {
    exchangeType: 1,
    token: '99926000',
  });
  assert.deepEqual(resolveAngelToken(INSTRUMENT_MAP.get(SENSEX_TOKEN)!, null), {
    exchangeType: 3,
    token: '99919000',
  });
  const reliance = Array.from(INSTRUMENT_MAP.values()).find((i) => i.yahooSymbol === 'RELIANCE.NS')!;
  assert.deepEqual(resolveAngelToken(reliance, master), { exchangeType: 1, token: '2885' });
  assert.deepEqual(resolveAngelToken({ ...reliance, yahooSymbol: 'RELIANCE.BO' }, master), {
    exchangeType: 3,
    token: '500325',
  });
});

test('stream ticks update the quote and derived futures', () => {
  const engine = new MarketEngine();
  const updated = engine.applyStreamTick(NIFTY_TOKEN, {
    exchangeType: 1,
    token: '99926000',
    exchangeTimestamp: Date.now(),
    ltp: 26123.45,
    open: 26000,
    high: 26200,
    low: 25950,
    prevClose: 26010,
  });
  const nifty = engine.getQuote(NIFTY_TOKEN)!;
  assert.equal(nifty.ltp, 26123.45);
  assert.equal(nifty.close, 26010);
  assert.equal(nifty.change, 113.45);
  assert.ok(engine.isLiveSynced());
  const fut = updated.find((q) => INSTRUMENT_MAP.get(q.token)?.instrumentType === 'FUT');
  assert.ok(fut, 'a NIFTY future was re-priced from the tick');
  assert.ok(Math.abs(fut!.ltp / 26123.45 - 1) < 0.01);
});

test('Indian market hours in IST', () => {
  // 2026-12-18 is a Friday. 10:00 IST = 04:30 UTC.
  assert.equal(isIndianMarketHours(Date.UTC(2026, 11, 18, 4, 30)), true);
  assert.equal(isIndianMarketHours(Date.UTC(2026, 11, 18, 11, 0)), false);
  assert.equal(isIndianMarketHours(Date.UTC(2026, 11, 19, 4, 30)), false);
});

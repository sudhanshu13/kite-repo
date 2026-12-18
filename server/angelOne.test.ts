import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addScripRow,
  base32Decode,
  emptyScripMaster,
  parseAngelExpiry,
  resolveDerivativeContract,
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
  const master: ScripMaster = emptyScripMaster();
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

test('maps our futures and options to the real Angel One contracts', () => {
  const master = emptyScripMaster();
  const rank = new Map<string, number>();
  const wanted = new Set(['NIFTY', 'SENSEX']);
  const add = (token: string, symbol: string, name: string, expiry: string, strike: string, type: string, seg: string) =>
    addScripRow(master, { token, symbol, name, expiry, strike, instrumenttype: type, exch_seg: seg }, rank, wanted);
  add('35001', 'NIFTY30DEC25FUT', 'NIFTY', '30DEC2025', '-1.000000', 'FUTIDX', 'NFO');
  add('35003', 'NIFTY29DEC26FUT', 'NIFTY', '29DEC2026', '-1.000000', 'FUTIDX', 'NFO');
  add('35004', 'NIFTY27JAN27FUT', 'NIFTY', '27JAN2027', '-1.000000', 'FUTIDX', 'NFO');
  add('41001', 'NIFTY22DEC2626000CE', 'NIFTY', '22DEC2026', '2600000.000000', 'OPTIDX', 'NFO');
  add('41002', 'NIFTY29DEC2626000CE', 'NIFTY', '29DEC2026', '2600000.000000', 'OPTIDX', 'NFO');
  add('41003', 'NIFTY29DEC2626000PE', 'NIFTY', '29DEC2026', '2600000.000000', 'OPTIDX', 'NFO');
  add('8001', 'SENSEX24DEC26FUT', 'SENSEX', '24DEC2026', '-1.000000', 'FUTIDX', 'BFO');
  add('9001', 'TCS29DEC26FUT', 'TCS', '29DEC2026', '-1.000000', 'FUTSTK', 'NFO'); // not wanted

  assert.equal(parseAngelExpiry('29DEC2026'), Date.UTC(2026, 11, 29));
  const now = Date.UTC(2026, 11, 18, 4, 0);
  const all = Array.from(INSTRUMENT_MAP.values());
  const niftyDec = all.find((i) => i.symbol === 'NIFTY DEC FUT')!;
  const niftyJan = all.find((i) => i.symbol === 'NIFTY JAN FUT')!;
  const niftyNov = all.find((i) => i.symbol === 'NIFTY NOV FUT')!;
  const sensexDec = all.find((i) => i.symbol === 'SENSEX DEC FUT')!;
  assert.deepEqual(resolveDerivativeContract(niftyDec, master, now), {
    exchangeType: 2,
    token: '35003',
    expiryMs: Date.UTC(2026, 11, 29),
  });
  assert.equal(resolveDerivativeContract(niftyJan, master, now)?.token, '35004');
  assert.equal(resolveDerivativeContract(niftyNov, master, now), null, 'November contracts are not listed');
  assert.equal(resolveDerivativeContract(sensexDec, master, now)?.exchangeType, 4);

  const ce = { ...niftyDec, instrumentType: 'CE' as const, strike: 26000, expiry: '22 DEC' };
  assert.equal(resolveDerivativeContract(ce, master, now)?.token, '41001', 'same-day weekly');
  assert.equal(
    resolveDerivativeContract({ ...ce, expiry: '24 DEC' }, master, now)?.token,
    '41002',
    'unlisted day falls back to the monthly expiry',
  );
  assert.equal(resolveDerivativeContract({ ...ce, instrumentType: 'PE', expiry: '24 DEC' }, master, now)?.token, '41003');
  assert.equal(resolveDerivativeContract({ ...ce, strike: 26050 }, master, now), null);
  assert.equal(master.derivs.has('NFO|TCS'), false);
});

test('a futures contract with its own stream price is not overwritten by the index estimate', () => {
  const engine = new MarketEngine();
  const fut = Array.from(INSTRUMENT_MAP.values()).find((i) => i.symbol === 'NIFTY DEC FUT')!;
  engine.ensureQuoteExists(fut.token);
  engine.applyStreamTick(fut.token, {
    exchangeType: 2,
    token: '35003',
    exchangeTimestamp: Date.now(),
    ltp: 26250.5,
    prevClose: 26100,
  });
  engine.applyStreamTick(NIFTY_TOKEN, {
    exchangeType: 1,
    token: '99926000',
    exchangeTimestamp: Date.now(),
    ltp: 26000,
    prevClose: 25900,
  });
  const q = engine.getQuote(fut.token)!;
  assert.equal(q.ltp, 26250.5);
  assert.equal(q.close, 26100);
  assert.equal(q.change, 150.5);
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

test('searches all listed NFO contracts the way Kite does', async () => {
  const { searchDerivativeContracts, buildDerivativeInstrument, looksLikeDerivativeQuery, tokenizeDerivQuery } =
    await import('./angelOne.ts');
  const master = emptyScripMaster();
  const rank = new Map<string, number>();
  const add = (token: string, symbol: string, name: string, expiry: string, strike: number, type: string) =>
    addScripRow(
      master,
      {
        token,
        symbol,
        name,
        expiry,
        strike: String(strike * 100),
        lotsize: '75',
        tick_size: '5.000000',
        instrumenttype: type,
        exch_seg: 'NFO',
      },
      rank,
    );
  add('100', 'NIFTY29DEC26FUT', 'NIFTY', '29DEC2026', -0.01, 'FUTIDX');
  for (const [exp, base] of [['22DEC2026', 1000], ['29DEC2026', 2000], ['26JAN2027', 3000]] as const) {
    for (const strike of [22900, 22950, 25750, 25800, 26000]) {
      add(String(base + strike / 50), `NIFTY${exp}${strike}CE`, 'NIFTY', exp, strike, 'OPTIDX');
      add(String(base + strike / 50 + 1), `NIFTY${exp}${strike}PE`, 'NIFTY', exp, strike, 'OPTIDX');
    }
  }
  add('9', 'NIFTYNXT5029DEC2670000CE', 'NIFTYNXT50', '29DEC2026', 70000, 'OPTIDX');
  add('8', 'NIFTY16DEC2626000CE', 'NIFTY', '16DEC2026', 26000, 'OPTIDX'); // expired

  const now = Date.UTC(2026, 11, 18, 4, 0);
  assert.deepEqual(tokenizeDerivQuery('nifty22dec'), ['nifty', '22', 'dec']);
  assert.equal(looksLikeDerivativeQuery('nifty 22 de'), true);
  assert.equal(looksLikeDerivativeQuery('nifty'), false);
  assert.equal(looksLikeDerivativeQuery('india cement'), false);

  const hits = searchDerivativeContracts(master, 'nifty 22 de', { now, spotFor: () => 25768 });
  assert.ok(hits.length > 0);
  // "22" is read as a strike first: 22900/22950 strikes in December come before the 22 DEC expiry.
  assert.ok(hits.slice(0, 8).every((h) => String(h.contract.strike).startsWith('22')));
  assert.ok(hits.every((h) => new Date(h.contract.expiryMs).getUTCMonth() === 11));
  assert.ok(hits.every((h) => h.contract.expiryMs >= Date.UTC(2026, 11, 18)), 'no expired contracts');

  const fut = searchDerivativeContracts(master, 'nifty fut', { now })[0];
  assert.equal(fut.contract.kind, 'FUT');

  const atm = searchDerivativeContracts(master, 'nifty dec ce', { now, spotFor: () => 25768 });
  assert.equal(atm[0].contract.strike, 25750, 'nearest strike to spot first');
  assert.equal(new Date(atm[0].contract.expiryMs).getUTCDate(), 22, 'nearest expiry first');
  assert.equal(searchDerivativeContracts(master, 'niftynxt50 dec', { now })[0].name, 'NIFTYNXT50');

  const monthly = searchDerivativeContracts(master, 'nifty 26000 ce', { now }).find(
    (h) => new Date(h.contract.expiryMs).getUTCDate() === 29,
  )!;
  const weekly = searchDerivativeContracts(master, 'nifty 26000 ce', { now }).find(
    (h) => new Date(h.contract.expiryMs).getUTCDate() === 22,
  )!;
  const spot = INSTRUMENT_MAP.get(NIFTY_TOKEN)!;
  const mInst = buildDerivativeInstrument(master, monthly, spot, now);
  assert.equal(mInst.symbol, 'NIFTY DEC 26000 CE');
  assert.equal(mInst.lotSize, 75);
  assert.equal(mInst.tickSize, 0.05);
  assert.equal(mInst.expiry, '29 DEC');
  assert.equal(mInst.daysToExpiry, 11);
  assert.equal(mInst.derivedFromToken, NIFTY_TOKEN);
  assert.equal(mInst.angelToken, monthly.contract.token);
  assert.equal(buildDerivativeInstrument(master, weekly, spot, now).symbol, 'NIFTY 22 DEC 26000 CE');
  assert.deepEqual(resolveAngelToken(mInst, master), { exchangeType: 2, token: monthly.contract.token });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { decodeLog, decodeLogs, toMoves, totals, reconcile, hourly, replaceFrom, short, exact, full, sentence, shortAddr, TOPIC, ADDRESS, BRIDGES } from '../src/ledger.js';

const real = JSON.parse(readFileSync(new URL('./fixtures/blocks.json', import.meta.url)));
const pad = (a) => '0x' + a.slice(2).padStart(64, '0');
const word = (n) => n.toString(16).padStart(64, '0');
const log = (address, topics, data, extra = {}) => ({ address, topics, data, blockNumber: '0x10', logIndex: '0x1', transactionHash: '0x' + 'ab'.repeat(32), blockTimestamp: '0x6b2d0000', ...extra });
const who = '0x1111111111111111111111111111111111111111';
const other = '0x2222222222222222222222222222222222222222';
const cctp = '0xfd78ee919681417d192449715b2594ab58f5d002';

test('a USDC mint by Circle itself is printing', () => {
  const e = decodeLog(log(ADDRESS.USDC, [TOPIC.Mint, pad(other), pad(who)], '0x' + word(5000000n)));
  assert.equal(e.kind, 'print'); assert.equal(e.amount, 5000000n); assert.equal(e.who, who); assert.equal(e.token, 'USDC');
});
test('a mint or burn by a Circle bridge contract is a move between chains, not new money', () => {
  assert.equal(decodeLog(log(ADDRESS.USDC, [TOPIC.Mint, pad(cctp), pad(who)], '0x' + word(1n))).kind, 'in');
  assert.equal(decodeLog(log(ADDRESS.USDC, [TOPIC.Burn, pad(cctp)], '0x' + word(1n))).kind, 'out');
  assert.equal(decodeLog(log(ADDRESS.USDC, [TOPIC.Burn, pad(other)], '0x' + word(1n))).kind, 'burn');
  assert.equal(Object.keys(BRIDGES).length, 4);
});
test('Tether issue, redeem, destroy and freeze', () => {
  assert.equal(decodeLog(log(ADDRESS.USDT, [TOPIC.Issue], '0x' + word(1000000000000000n))).kind, 'print');
  assert.equal(decodeLog(log(ADDRESS.USDT, [TOPIC.Redeem], '0x' + word(7n))).kind, 'burn');
  const d = decodeLog(log(ADDRESS.USDT, [TOPIC.Destroy], pad(who) + word(42n)));
  assert.equal(d.kind, 'destroy'); assert.equal(d.amount, 42n); assert.equal(d.who, who);
  assert.equal(decodeLog(log(ADDRESS.USDT, [TOPIC.FreezeT], pad(who))).kind, 'freeze');
  assert.equal(decodeLog(log(ADDRESS.USDC, [TOPIC.Freeze, pad(who)], '0x')).kind, 'freeze');
});
test('anything else is ignored, never guessed', () => {
  assert.equal(decodeLog(log(who, [TOPIC.Mint, pad(other), pad(who)], '0x' + word(1n))), null);
  assert.equal(decodeLog(log(ADDRESS.USDC, ['0x' + '0'.repeat(64)], '0x')), null);
  assert.equal(decodeLog(log(ADDRESS.USDC, [TOPIC.Issue], '0x' + word(1n))), null);
  assert.equal(decodeLog(log(ADDRESS.USDC, [TOPIC.Burn, pad(who)], '0x' + word(1n), { removed: true })), null);
});
test('a missing block time is estimated from the newest block', () => {
  const [e] = decodeLogs([log(ADDRESS.USDT, [TOPIC.Redeem], '0x' + word(7n), { blockTimestamp: undefined })], 0x12, 1000);
  assert.equal(e.ts, 1000 - 2 * 12);
});
test('logs of one transaction and kind are one move', () => {
  const a = decodeLog(log(ADDRESS.USDC, [TOPIC.Mint, pad(cctp), pad(who)], '0x' + word(100n)));
  const b = decodeLog(log(ADDRESS.USDC, [TOPIC.Mint, pad(cctp), pad(other)], '0x' + word(900000n), { logIndex: '0x2' }));
  const moves = toMoves([a, b]);
  assert.equal(moves.length, 1); assert.equal(moves[0].amount, 900100n); assert.equal(moves[0].who, other);
});
test('re-reading recent blocks replaces them, so reorgs do not double count', () => {
  const at = (block, index, amount) => ({ block, index, amount, kind: 'print', token: 'USDC' });
  const old = [at(10, 0, 1n), at(11, 0, 2n), at(12, 0, 3n)];
  const next = replaceFrom(old, [at(11, 0, 2n), at(12, 5, 9n), at(12, 5, 9n)], 11);
  assert.deepEqual(next.map((e) => [e.block, e.amount]), [[10, 1n], [11, 2n], [12, 9n]]);
  assert.deepEqual(replaceFrom(next, [], 13, 11).map((e) => e.block), [11, 12]);
});
test('the books balance', () => {
  const ev = [{ token: 'USDC', kind: 'print', amount: 10n }, { token: 'USDC', kind: 'out', amount: 4n }, { token: 'USDC', kind: 'freeze', amount: 0n }, { token: 'USDT', kind: 'destroy', amount: 1n }];
  assert.equal(reconcile(100n, 106n, ev, 'USDC').diff, 0n);
  assert.equal(reconcile(100n, 107n, ev, 'USDC').diff, -1n);
  assert.equal(reconcile(100n, 99n, ev, 'USDT').diff, 0n);
});
test('real blocks: decoded events explain the change in total supply exactly', () => {
  for (const sample of real.samples) {
    const events = decodeLogs(sample.logs, sample.head, sample.headTs);
    for (const token of ['USDC', 'USDT']) {
      const r = reconcile(BigInt(sample.supply[token].start), BigInt(sample.supply[token].end), events, token);
      assert.equal(r.diff, 0n, token + ' in blocks ' + sample.from + '-' + sample.head);
    }
  }
});
test('the saved copy in data/ is real and balances too', () => {
  const s = JSON.parse(readFileSync(new URL('../data/snapshot.json', import.meta.url)));
  const events = decodeLogs(s.logs, s.head, s.headTs);
  assert.ok(events.length > 0);
  assert.equal(s.head - s.from + 1, 300);
  for (const token of ['USDC', 'USDT']) assert.equal(reconcile(BigInt(s.supply[token].start), BigInt(s.supply[token].end), events, token).diff, 0n);
});
test('hourly buckets keep every unit', () => {
  const moves = [{ kind: 'print', amount: 5n, ts: 100000 }, { kind: 'burn', amount: 2n, ts: 100000 - 3 * 3600 }, { kind: 'in', amount: 1n, ts: 0 }];
  const b = hourly(moves, 100000);
  assert.equal(b.length, 24); assert.equal(b[23].up, 5n); assert.equal(b[20].down, 2n); assert.equal(b[0].up, 1n);
  assert.equal(totals(moves).print, 5n);
});
test('amounts read well and never round up', () => {
  assert.equal(short(1999999n), '1.99');
  assert.equal(short(5000000n), '5');
  assert.equal(short(999999999999n), '999K');
  assert.equal(short(1999999999999n), '1.9M');
  assert.equal(short(1009999999000000n), '1B');
  assert.equal(short(0n), '0');
  assert.equal(short(5000n), '<0.01');
  assert.equal(exact(5000000n), '5');
  assert.equal(exact(1234567n), '1.23');
  assert.equal(exact(5000n), '0.005000');
  assert.equal(full(1234567000000n), '1,234,567');
  assert.equal(full(-1n, 6), '-0.000001');
  assert.equal(shortAddr(who), '0x1111…\u20601111');
});
test('every kind of move has a plain sentence', () => {
  for (const kind of ['print', 'burn', 'in', 'out', 'destroy', 'freeze', 'unfreeze']) {
    for (const token of ['USDC', 'USDT']) assert.match(sentence({ kind, token, amount: 1000000n, who, via: 'CCTP' }), /\.$/);
  }
});

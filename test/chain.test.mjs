import test from 'node:test';
import assert from 'node:assert/strict';
import { createChain } from '../src/chain.js';

const eps = [{ name: 'a', url: 'http://a', range: 7300, call: true }, { name: 'b', url: 'http://b', range: 1500, call: true }];
const answer = (result) => ({ ok: true, json: async () => ({ result }) });
function fake(plan) {
  const calls = [];
  const fetchFn = async (url, opts) => {
    const { method, params } = JSON.parse(opts.body);
    calls.push([url, method, params]);
    return plan(url, method, params, opts);
  };
  return { calls, fetchFn };
}
const node = (method) => (method === 'eth_getBlockByNumber' ? answer({ number: '0x2000', timestamp: '0x64' }) : answer([]));

test('moves to the next node when one is down, and rests the broken one', async () => {
  const f = fake((url, m) => (url === 'http://a' ? { ok: false, status: 500 } : node(m)));
  const chain = createChain({ endpoints: eps, fetchFn: f.fetchFn });
  const r = await chain.since({ span: 300 });
  assert.equal(r.head, 0x2000); assert.equal(r.from, 0x2000 - 299); assert.equal(chain.source, 'b');
  f.calls.length = 0;
  await chain.since({ span: 300 });
  assert.ok(f.calls.every((c) => c[0] === 'http://b'));
});
test('a long read is split to fit the node', async () => {
  const f = fake((url, m) => (url === 'http://a' ? { ok: false, status: 429 } : node(m)));
  await createChain({ endpoints: eps, fetchFn: f.fetchFn }).since({ span: 7200 });
  const ranges = f.calls.filter((c) => c[1] === 'eth_getLogs').map((c) => [Number(c[2][0].fromBlock), Number(c[2][0].toBlock)]);
  assert.equal(ranges.length, 5);
  assert.equal(ranges[0][0], 0x2000 - 7199); assert.equal(ranges.at(-1)[1], 0x2000);
  for (let i = 1; i < ranges.length; i++) assert.equal(ranges[i][0], ranges[i - 1][1] + 1);
});
test('a slow node is given up on', async () => {
  const f = fake((url, m, p, opts) => (url === 'http://a' ? new Promise((_, no) => opts.signal.addEventListener('abort', () => no(new Error('aborted')))) : node(m)));
  const r = await createChain({ endpoints: eps, fetchFn: f.fetchFn, timeout: 30 }).since({ span: 10 });
  assert.equal(r.head, 0x2000);
});
test('errors in the answer count as failure; if every node fails it says so', async () => {
  const f = fake(() => ({ ok: true, json: async () => ({ error: { message: 'nope' } }) }));
  await assert.rejects(createChain({ endpoints: eps, fetchFn: f.fetchFn }).since({ span: 10 }), /nope/);
});
test('total supply comes from one node, and junk answers are refused', async () => {
  const f = fake((url) => answer(url === 'http://a' ? '0x' : '0x' + '0'.repeat(62) + '64'));
  const s = await createChain({ endpoints: eps, fetchFn: f.fetchFn }).supply(1, 2);
  assert.equal(s.source, 'b'); assert.equal(s.USDC.start, 100n);
});

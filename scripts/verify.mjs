// Cross-check: reads the same blocks from two unrelated nodes, compares every event,
// then checks the events against the token contracts' own total supply.
import { createChain, ENDPOINTS } from '../src/chain.js';
import { decodeLogs, reconcile, toMoves, totals, full } from '../src/ledger.js';

const pick = (name) => createChain({ endpoints: ENDPOINTS.filter((e) => e.name === name), timeout: 30000 });
// Free nodes drop requests now and then, so give each read a few tries.
const retry = async (job, left = 4) => {
  try { return await job(); } catch (e) { if (left <= 1) throw e; await new Promise((r) => setTimeout(r, 4000)); return retry(job, left - 1); }
};
const a = pick('PublicNode'), b = pick(process.argv[2] || 'MEV Blocker');
const head = (await retry(() => a.since({ span: 1 }))).head - 8;
const spans = [[head - 99, head], [head - 399, head - 100], [head - 1999, head - 400], [head - 7199, head]];
for (const [from, to] of spans) {
  const read = async (c) => {
    const res = await retry(() => c.since({ from }));
    return decodeLogs(res.logs, res.head, res.headTs).filter((e) => e.block <= to);
  };
  const [x, y] = await Promise.all([read(a), read(b)]);
  const key = (e) => [e.block, e.index, e.tx, e.kind, e.token, e.amount, e.who].join();
  const ys = new Set(y.map(key));
  const same = x.length === y.length && x.every((e) => ys.has(key(e)));
  const supply = await retry(() => a.supply(from - 1, to).catch(() => b.supply(from - 1, to)).catch(() => createChain().supply(from - 1, to)));
  const t = totals(toMoves(x));
  console.log('blocks ' + from + '-' + to + ': ' + x.length + ' events vs ' + y.length + (same ? ' (identical)' : ' (DIFFERENT)'));
  console.log('  printed ' + full(t.print, 2) + ', burned ' + full(t.burn, 2) + ', arrived ' + full(t.in, 2) + ', left ' + full(t.out, 2) + ', destroyed ' + full(t.destroy, 2) + ', freezes ' + t.freeze);
  for (const token of ['USDC', 'USDT']) {
    const r = reconcile(supply[token].start, supply[token].end, x, token);
    console.log('  ' + token + ' supply ' + full(r.start, 2) + ' + ' + full(r.added, 2) + ' - ' + full(r.removed, 2) + ' vs ' + full(r.end, 2) + ' -> difference ' + full(r.diff, 6));
  }
}

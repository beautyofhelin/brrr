// Talks to public Ethereum nodes. No key. If one is slow, down or says no, the next one is tried.
import { FILTER, ADDRESS } from './ledger.js';

export const ENDPOINTS = [
  { name: 'PublicNode', url: 'https://ethereum-rpc.publicnode.com', range: 7300, call: true, recentOnly: true },
  { name: 'Tenderly', url: 'https://gateway.tenderly.co/public/mainnet', range: 1500, call: true },
  { name: 'MEV Blocker', url: 'https://rpc.mevblocker.io', range: 10000, call: true },
  { name: 'Flashbots', url: 'https://rpc.flashbots.net', range: 2000, call: false },
  { name: 'dRPC', url: 'https://eth.drpc.org', range: 100, call: true },
];

const hex = (n) => '0x' + n.toString(16);

export function createChain({ endpoints = ENDPOINTS, fetchFn = (...a) => fetch(...a), timeout = 9000, now = () => Date.now() } = {}) {
  const quick = Math.min(timeout, 5000); // single small reads
  const rest = new Map(); // url -> { until, fails }
  let last = endpoints[0];

  async function once(ep, method, params, ms = timeout) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), ms);
    try {
      const res = await fetchFn(ep.url, {
        method: 'POST', headers: { 'content-type': 'application/json' }, signal: ctl.signal,
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const body = await res.json();
      if (body.error) throw new Error(body.error.message || 'node error');
      if (body.result === undefined) throw new Error('empty answer');
      return body.result;
    } finally { clearTimeout(timer); }
  }

  // Healthy nodes first, resting ones only if nothing else is left.
  function order(filter = () => true) {
    const t = now();
    const list = endpoints.filter(filter);
    return [...list.filter((e) => !(rest.get(e.url)?.until > t)), ...list.filter((e) => rest.get(e.url)?.until > t)];
  }

  async function withAny(filter, job, old = false) {
    let error;
    const list = order(filter);
    // Some free nodes only answer about recent blocks; ask the others first for anything older.
    if (old) list.sort((a, b) => !!a.recentOnly - !!b.recentOnly);
    for (const ep of list) {
      try {
        const out = await job(ep);
        rest.delete(ep.url);
        last = ep;
        return out;
      } catch (e) {
        error = e;
        // "I don't have that old data" is not an outage, so no rest for that.
        if (!/archive|range|limited to/i.test(e.message)) {
          const fails = (rest.get(ep.url)?.fails || 0) + 1;
          rest.set(ep.url, { fails, until: now() + Math.min(120000, 5000 * 2 ** (fails - 1)) });
        }
      }
    }
    throw error || new Error('no data source available');
  }

  async function logs(ep, from, to) {
    const out = [];
    for (let a = from; a <= to; a += ep.range) {
      const part = await once(ep, 'eth_getLogs', [{ ...FILTER, fromBlock: hex(a), toBlock: hex(Math.min(to, a + ep.range - 1)) }], timeout + 6000);
      if (!Array.isArray(part)) throw new Error('bad answer');
      out.push(...part);
    }
    return out;
  }

  async function header(ep, tag) {
    const b = await once(ep, 'eth_getBlockByNumber', [tag, false]);
    if (!b) throw new Error('block not found');
    return { number: Number(b.number), ts: Number(b.timestamp) };
  }

  return {
    get source() { return last.name; },
    // Newest block plus every matching event from "from" (or the last "span" blocks) up to it, from one node.
    since({ from, span }) {
      // A node that can do it in few requests is preferred for long reads.
      const big = !from;
      return withAny((e) => !big || e.range >= 1500, async (ep) => {
        const head = await header(ep, 'latest');
        const start = from ? Math.min(from, head.number) : head.number - span + 1;
        if (from && head.number - start > ep.range * 8) throw new Error('range too large');
        return { head: head.number, headTs: head.ts, from: start, logs: await logs(ep, start, head.number) };
      });
    },
    // USDC and USDT total supply at two exact blocks, from one node.
    supply(startBlock, endBlock) {
      return withAny((e) => e.call, async (ep) => {
        const at = async (token, block) => {
          const r = await once(ep, 'eth_call', [{ to: ADDRESS[token], data: '0x18160ddd' }, hex(block)]);
          if (!/^0x[0-9a-f]+$/i.test(r) || r.length < 10) throw new Error('bad answer');
          return BigInt(r);
        };
        const [a, b, c, d] = await Promise.all([at('USDC', startBlock), at('USDC', endBlock), at('USDT', startBlock), at('USDT', endBlock)]);
        return { source: ep.name, USDC: { start: a, end: b }, USDT: { start: c, end: d } };
      }, true);
    },
    receipt(hash) {
      return withAny((e) => true, async (ep) => {
        const r = await once(ep, 'eth_getTransactionReceipt', [hash], quick);
        if (!r) {
          // One node saying "never heard of it" is not enough; ask a second one.
          const other = endpoints.find((e) => e !== ep);
          const again = other ? await once(other, 'eth_getTransactionReceipt', [hash], quick).catch(() => null) : null;
          return again;
        }
        return r;
      });
    },
    block(n) {
      return withAny((e) => true, async (ep) => {
        const head = await header(ep, 'latest');
        if (n > head.number) return { future: true, head: head.number };
        const b = await header(ep, hex(n));
        return { ts: b.ts, head: head.number, logs: await logs(ep, n, n) };
      }, true);
    },
    txTime(blockNumber) {
      return withAny((e) => true, async (ep) => (await header(ep, hex(blockNumber))).ts);
    },
  };
}

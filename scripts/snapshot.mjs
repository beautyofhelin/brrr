// Saves one real hour (300 blocks) of events, plus the contracts' total supply at both ends.
import { writeFileSync } from 'node:fs';
import { createChain } from '../src/chain.js';

const chain = createChain();
const res = await chain.since({ span: 300 });
const supply = await chain.supply(res.from - 1, res.head);
const logs = res.logs.map(({ address, topics, data, blockNumber, transactionHash, logIndex, blockTimestamp }) => ({ address, topics, data, blockNumber, transactionHash, logIndex, blockTimestamp }));
const s = (v) => ({ start: v.start.toString(), end: v.end.toString() });
writeFileSync(new URL('../data/snapshot.json', import.meta.url), JSON.stringify({
  note: 'Real Ethereum mainnet events, blocks ' + res.from + ' to ' + res.head,
  savedAt: new Date().toISOString(), from: res.from, head: res.head, headTs: res.headTs,
  supply: { source: supply.source, USDC: s(supply.USDC), USDT: s(supply.USDT) }, logs,
}));
console.log('saved blocks', res.from, 'to', res.head, '-', logs.length, 'events');

// Turns raw Ethereum event logs into "moves" of USDC and USDT, and nothing more than the logs say.
export const DECIMALS = 6; // both tokens use 6
export const TOKENS = {
  '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48': 'USDC',
  '0xdac17f958d2ee523a2206206994597c13d831ec7': 'USDT',
};
export const ADDRESS = { USDC: '0xa0b86991c6218b36c1d19d4a2e9eb0ce3606eb48', USDT: '0xdac17f958d2ee523a2206206994597c13d831ec7' };
export const TOPIC = {
  Mint: '0xab8530f87dc9b59234c4623bf917212bb2536d647574c8e7e5da92c2ede0c9f8', // USDC Mint(minter,to,amount)
  Burn: '0xcc16f5dbb4873280815c1ee09dbd06736cffcc184412cf7a71a0fdb75d397ca5', // USDC Burn(burner,amount)
  Issue: '0xcb8241adb0c3fdb35b70c24ce35c5eb0c17af7431c99f827d44a445ca624176a', // USDT Issue(amount)
  Redeem: '0x702d5967f45f6513a38ffc42d6ba9bf230bd40e8f53b16363c7eb4fd2deb9a44', // USDT Redeem(amount)
  Destroy: '0x61e6e66b0d6339b2980aecc6ccc0039736791f0ccde9ed512e789a7fbdd698c6', // USDT DestroyedBlackFunds(user,amount)
  Freeze: '0xffa4e6181777692565cf28528fc88fd1516ea86b56da075235fa575af6a4b855', // USDC Blacklisted(account)
  Unfreeze: '0x117e3210bb9aa7d9baff172026820255c6f6c30ba8999d1c2fd88e2848137c4e', // USDC UnBlacklisted(account)
  FreezeT: '0x42e160154868087d6bfdc0ca23d96a1c1cfa32f1b72ba9ba27b69b98a0d819dc', // USDT AddedBlackList(user)
  UnfreezeT: '0xd7e9ec6e6ecd65492dce6bf513cd6867560d49544421d0783ddf06e76c24470c', // USDT RemovedBlackList(user)
};
export const FILTER = { address: Object.values(ADDRESS), topics: [Object.values(TOPIC)] };
// Circle's own cross-chain contracts. A mint or burn by one of these is money changing chains, not new money.
export const BRIDGES = {
  '0xfd78ee919681417d192449715b2594ab58f5d002': 'CCTP',    // TokenMinterV2
  '0xc4922d64a24675e16e1586e3e3aa56c06fabe907': 'CCTP',    // TokenMinter (v1)
  '0x2222222d7164433c4c09b0b0d809a9b52c04c205': 'Gateway', // GatewayMinter
  '0x77777777dcc4d5a8b6e418fd04d8997ef11000ee': 'Gateway', // GatewayWallet
};
export const KINDS = ['print', 'burn', 'in', 'out', 'destroy', 'freeze', 'unfreeze'];

const addr = (word) => '0x' + word.slice(-40).toLowerCase();
const words = (data) => (data.slice(2).match(/.{64}/g) || []);

export function decodeLog(log) {
  const token = TOKENS[String(log.address).toLowerCase()];
  if (!token || log.removed) return null;
  const [t0, t1, t2] = log.topics;
  const d = words(log.data || '0x');
  let kind, amount = 0n, who = '', by = '';
  if (token === 'USDC' && t0 === TOPIC.Mint && t1 && t2 && d[0]) {
    by = addr(t1); who = addr(t2); amount = BigInt('0x' + d[0]); kind = BRIDGES[by] ? 'in' : 'print';
  } else if (token === 'USDC' && t0 === TOPIC.Burn && t1 && d[0]) {
    by = addr(t1); who = by; amount = BigInt('0x' + d[0]); kind = BRIDGES[by] ? 'out' : 'burn';
  } else if (token === 'USDT' && (t0 === TOPIC.Issue || t0 === TOPIC.Redeem) && d[0]) {
    amount = BigInt('0x' + d[0]); kind = t0 === TOPIC.Issue ? 'print' : 'burn';
  } else if (token === 'USDT' && t0 === TOPIC.Destroy && d[1]) {
    who = addr(d[0]); amount = BigInt('0x' + d[1]); kind = 'destroy';
  } else if (token === 'USDC' && (t0 === TOPIC.Freeze || t0 === TOPIC.Unfreeze) && t1) {
    who = addr(t1); kind = t0 === TOPIC.Freeze ? 'freeze' : 'unfreeze';
  } else if (token === 'USDT' && (t0 === TOPIC.FreezeT || t0 === TOPIC.UnfreezeT) && d[0]) {
    who = addr(d[0]); kind = t0 === TOPIC.FreezeT ? 'freeze' : 'unfreeze';
  } else return null;
  return {
    kind, token, amount, who, by,
    tx: log.transactionHash, block: Number(log.blockNumber), index: Number(log.logIndex),
    ts: log.blockTimestamp ? Number(log.blockTimestamp) : 0,
  };
}

export function decodeLogs(logs, head, headTs) {
  const out = [];
  for (const log of logs) {
    const e = decodeLog(log);
    if (!e) continue;
    if (!e.ts) e.ts = headTs - (head - e.block) * 12; // estimate, only if the node omits the time
    out.push(e);
  }
  return out;
}

// Replace everything from block "from" onwards. This is what makes reorgs and re-reads safe.
export function replaceFrom(events, fresh, from, oldest = 0) {
  const kept = events.filter((e) => e.block < from && e.block >= oldest);
  const seen = new Set();
  for (const e of fresh) {
    const k = e.block + ':' + e.index;
    if (e.block < from || e.block < oldest || seen.has(k)) continue;
    seen.add(k);
    kept.push(e);
  }
  return kept.sort((a, b) => a.block - b.block || a.index - b.index);
}

// One move = one transaction doing one kind of thing with one token (fees split across logs are summed).
export function toMoves(events) {
  const map = new Map();
  for (const e of events) {
    const id = e.tx + ':' + e.kind + ':' + e.token;
    let m = map.get(id);
    if (!m) {
      m = { id, kind: e.kind, token: e.token, amount: 0n, tx: e.tx, block: e.block, index: e.index, ts: e.ts, who: e.who, by: e.by, via: BRIDGES[e.by] || '', parts: 0, top: -1n };
      map.set(id, m);
    }
    m.amount += e.amount; m.parts++;
    if (e.amount > m.top) { m.top = e.amount; m.who = e.who; m.by = e.by; m.via = BRIDGES[e.by] || ''; }
  }
  return [...map.values()];
}

export function totals(moves) {
  const t = { print: 0n, burn: 0n, in: 0n, out: 0n, destroy: 0n, freeze: 0, unfreeze: 0 };
  for (const m of moves) {
    if (m.kind === 'freeze' || m.kind === 'unfreeze') t[m.kind]++;
    else t[m.kind] += m.amount;
  }
  return t;
}

export const sign = (kind) => (kind === 'print' || kind === 'in' ? 1n : kind === 'burn' || kind === 'out' || kind === 'destroy' ? -1n : 0n);

// Total supply at the start + everything added - everything removed must equal total supply at the end.
export function reconcile(start, end, events, token) {
  let net = 0n, added = 0n, removed = 0n;
  for (const e of events) {
    if (e.token !== token) continue;
    const s = sign(e.kind);
    if (s > 0n) added += e.amount; else if (s < 0n) removed += e.amount;
    net += s * e.amount;
  }
  return { start, end, added, removed, diff: start + net - end };
}

export function hourly(moves, endTs, hours = 24) {
  const b = Array.from({ length: hours }, (_, i) => ({ from: endTs - (hours - i) * 3600, up: 0n, down: 0n, n: 0 }));
  for (const m of moves) {
    const s = sign(m.kind);
    if (!s) continue;
    const i = Math.min(hours - 1, Math.max(0, hours - 1 - Math.floor((endTs - m.ts) / 3600)));
    if (s > 0n) b[i].up += m.amount; else b[i].down += m.amount;
    b[i].n++;
  }
  return b;
}

export const toNumber = (units) => Number(units) / 1e6;

export function full(units, decimals = 0) {
  const neg = units < 0n; if (neg) units = -units;
  const whole = (units / 1000000n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  const frac = decimals ? '.' + (units % 1000000n).toString().padStart(6, '0').slice(0, decimals) : '';
  return (neg ? '-' : '') + whole + frac;
}

export function short(units) {
  const n = toNumber(units);
  const cut = (v, s) => (v >= 100 ? Math.floor(v) : Math.floor(v * 10) / 10) + s;
  if (n >= 1e9) return (Math.floor(n / 1e7) / 100) + 'B';
  if (n >= 1e6) return cut(n / 1e6, 'M');
  if (n >= 1e3) return cut(n / 1e3, 'K');
  if (n === 0) return '0';
  if (n >= 100) return Math.floor(n).toString();
  if (n >= 1) return (units % 1000000n === 0n ? n.toString() : (Math.floor(n * 100) / 100).toFixed(2));
  return n < 0.01 ? '<0.01' : n.toFixed(2);
}

export const exact = (units) => (units % 1000000n === 0n ? full(units) : full(units, units < 1000000n ? 6 : 2));
export const shortAddr = (a) => (a ? a.slice(0, 6) + '…\u2060' + a.slice(-4) : '');

export function sentence(m) {
  const amt = exact(m.amount) + ' ' + m.token;
  const who = shortAddr(m.who);
  const company = m.token === 'USDC' ? 'Circle' : 'Tether';
  switch (m.kind) {
    case 'print':
      return m.token === 'USDT'
        ? 'Tether printed ' + amt + ' into its own treasury. It may not be in circulation yet.'
        : 'Circle printed ' + amt + ' for ' + who + '.';
    case 'burn': return company + ' burned ' + amt + '. Those tokens no longer exist.';
    case 'in': return amt + ' arrived from another chain for ' + who + ', through Circle’s ' + m.via + '.';
    case 'out': return amt + ' left Ethereum for use on another chain, through Circle’s ' + m.via + '.';
    case 'destroy': return 'Tether destroyed ' + amt + ' that was frozen at ' + who + '.';
    case 'freeze': return company + ' froze ' + who + '. That address can’t move its ' + m.token + ' now.';
    case 'unfreeze': return company + ' unfroze ' + who + '. It can move its ' + m.token + ' again.';
    default: return '';
  }
}

export const LABEL = { print: 'Printed', burn: 'Burned', in: 'Arrived', out: 'Left', destroy: 'Destroyed', freeze: 'Frozen', unfreeze: 'Unfrozen' };

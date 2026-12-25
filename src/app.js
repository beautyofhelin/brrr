import { decodeLogs, replaceFrom, toMoves, totals, hourly, reconcile, sign, full, short, exact, shortAddr, sentence, LABEL, toNumber } from './ledger.js';
import { createChain } from './chain.js';
import { createSound } from './sound.js';

const SPAN = 7200; // 24 hours of 12-second slots
const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const reduced = calm.matches;
const chain = createChain();
const sound = createSound();

const state = { mode: 'loading', events: [], moves: [], head: 0, headTs: 0, from: 0, seen: new Set(), savedAt: '', supply: null };
let scene = null, replay = null, selected = null, queueTimers = [], pollTimer = 0, fails = 0;

const clockTime = (ts) => new Date(ts * 1000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const dayTime = (ts) => new Date(ts * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const num = (n) => n.toLocaleString('en-US');
const plural = (n, word) => num(n) + ' ' + word + (n === 1 ? '' : 's');
const txUrl = (h) => 'https://etherscan.io/tx/' + h;
const movers = (moves) => moves.filter((m) => sign(m.kind) !== 0n);
const biggest = (moves, n) => movers(moves).sort((a, b) => (b.amount > a.amount ? 1 : b.amount < a.amount ? -1 : b.block - a.block)).slice(0, n);

function el(tag, props = {}, ...kids) {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k === 'class') node.className = v; else if (k.startsWith('on')) node.addEventListener(k.slice(2), v); else node.setAttribute(k, v);
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
}

// ---------- numbers on screen ----------
function showTotals(t) {
  $('n-print').textContent = full(t.print);
  $('n-burn').textContent = short(t.burn + t.destroy);
  $('n-in').textContent = short(t.in);
  $('n-out').textContent = short(t.out);
  if (!scene) return;
  scene.signs.press.set('+' + short(t.print));
  scene.signs.furnace.set('−' + short(t.burn + t.destroy));
  scene.signs.portal.set('+' + short(t.in) + '  −' + short(t.out));
  if (reduced) scene.render();
}

function showHeadline() {
  const span = state.mode === 'saved' ? 'one saved hour' : 'last 24 hours';
  $('k-print').textContent = 'Printed, ' + span;
}

function showStatus() {
  const pill = $('status');
  let text, kind;
  if (state.mode === 'loading') { text = 'Reading Ethereum…'; kind = 'wait'; }
  else if (state.mode === 'saved') { text = 'Saved copy · ' + state.savedAt; kind = 'saved'; }
  else if (fails > 1 || !navigator.onLine) { text = 'No connection · shown up to ' + clockTime(state.headTs); kind = 'saved'; }
  else {
    const age = Math.max(0, Math.round(Date.now() / 1000 - state.headTs));
    if (age > 90) { text = 'Delayed · block ' + num(state.head); kind = 'saved'; }
    else { text = 'Live · block ' + num(state.head); kind = 'live'; }
  }
  if (pill.textContent !== text) pill.textContent = text;
  pill.dataset.kind = kind;
}

let tickerMove = null;
function say(move, lead) {
  tickerMove = move;
  $('say').textContent = move ? sentence(move) : lead;
  $('say-meta').textContent = move ? (lead ? lead + ' · ' : '') + clockTime(move.ts) + ' · tap for details' : '';
  $('ticker').disabled = !move;
  $('ticker').dataset.kind = move ? move.kind : '';
}

// ---------- lists below the scene ----------
function drawList() {
  const top = biggest(state.moves, 12);
  $('list').replaceChildren(...top.map((m) => el('li', {},
    el('button', { type: 'button', class: 'row', 'data-kind': m.kind, onclick: () => { open(m); toStage(); scene?.fire(m); } },
      el('b', {}, LABEL[m.kind] + ' ' + short(m.amount) + ' ' + m.token),
      el('span', {}, sentence(m)),
      el('small', {}, dayTime(m.ts) + ' · block ' + num(m.block))))));
  $('list-title').textContent = state.mode === 'saved' ? 'Biggest moves in the saved hour' : 'Biggest moves, last 24 hours';
  const t = totals(state.moves);
  $('freezes').textContent = plural(t.freeze, 'address freeze') + ' and ' + plural(t.unfreeze, 'unfreeze') + ' in this window.';
  $('net').textContent = netLine(t);
}
// Printed and burned are gross: what changes the supply is what is left after all of it.
function netLine(t) {
  const net = t.print + t.in - t.burn - t.destroy - t.out;
  return 'Net change in supply on Ethereum ' + (state.mode === 'saved' ? 'in the saved hour' : 'in the last 24 hours') + ': ' + (net < 0n ? '−' + full(-net) : '+' + full(net)) + '.';
}
const toStage = () => $('stage').scrollIntoView({ behavior: reduced ? 'auto' : 'smooth' });

function refresh({ counters = true } = {}) {
  state.moves = toMoves(state.events);
  if (!replay) {
    if (counters) showTotals(totals(state.moves));
    scene?.setSkyline(hourly(state.moves, state.headTs));
  }
  drawList();
}

// ---------- the day, replayed ----------
function playDay(seconds, { opening = false } = {}) {
  if (!state.moves.length) return;
  stopReplay();
  const moves = [...state.moves].sort((a, b) => a.ts - b.ts);
  if (reduced || !scene) { showTotals(totals(moves)); scene?.setPile(moves.filter((m) => sign(m.kind) > 0n).slice(-160)); return; }
  const loud = new Set(biggest(moves, 5).map((m) => m.id));
  const weight = movers(moves).reduce((s, m) => s + Math.pow(toNumber(m.amount) / 1000, 0.36) + 0.05, 0);
  const perWeight = (opening ? 850 : 1500) / weight;
  const startTs = moves[0].ts, endTs = state.headTs;
  // Start with a few bills already on the floor so the room never looks empty.
  scene.setPile(biggest(moves, 60).filter((m) => m.kind === 'print' || m.kind === 'in').slice(20));
  replay = { i: 0, t0: performance.now(), bank: 0, moves: [], last: 0 };
  document.body.classList.add('replaying');
  $('replay').textContent = 'Stop';
  say(null, state.mode === 'saved' ? 'This is one saved hour of Ethereum’s money printer.' : 'This is the last 24 hours of Ethereum’s money printer.');
  const tick = () => {
    if (!replay) return;
    const k = Math.min(1, (performance.now() - replay.t0) / (seconds * 1000));
    const upto = startTs + (endTs - startTs) * k;
    while (replay.i < moves.length && moves[replay.i].ts <= upto) {
      const m = moves[replay.i++];
      replay.moves.push(m);
      if (!sign(m.kind)) { scene.fire(m, { loud: false }); continue; }
      const want = Math.pow(toNumber(m.amount) / 1000, 0.36) + 0.05;
      replay.bank += want * perWeight;
      const isLoud = loud.has(m.id);
      if (replay.bank >= 1 || isLoud) {
        const n = Math.max(1, Math.floor(replay.bank));
        replay.bank = Math.max(0, replay.bank - n);
        scene.fire(m, { scale: Math.min(1, n / Math.max(1, want * 1.2)), loud: isLoud });
        sound.play(m.kind, isLoud);
        if (isLoud) say(m, 'Replay');
      }
    }
    if (performance.now() - replay.last > 90 || k === 1) {
      replay.last = performance.now();
      showTotals(totals(replay.moves));
      scene.setSkyline(hourly(replay.moves, endTs));
      $('clock').textContent = clockTime(upto);
    }
    if (k < 1) replay.frame = requestAnimationFrame(tick);
    else { stopReplay(); say(biggest(state.moves, 1)[0], state.mode === 'saved' ? 'Biggest in the saved hour' : 'Biggest of the day'); }
  };
  replay.frame = requestAnimationFrame(tick);
  // Open with the day's biggest print so the first seconds show what this machine does.
  const star = opening && biggest(moves, moves.length).find((m) => m.kind === 'print' || m.kind === 'in');
  if (star) replay.opener = setTimeout(() => scene.fire(star, { scale: 0.7 }), 900);
}
function stopReplay() {
  if (!replay) return;
  cancelAnimationFrame(replay.frame);
  clearTimeout(replay.opener);
  replay = null;
  document.body.classList.remove('replaying');
  $('clock').textContent = '';
  $('replay').textContent = 'Replay the day';
  showTotals(totals(state.moves));
  scene?.setSkyline(hourly(state.moves, state.headTs));
}

// ---------- live ----------
function clearQueue() { queueTimers.forEach(clearTimeout); queueTimers = []; }
function announce(fresh) {
  clearQueue();
  const order = fresh.sort((a, b) => a.block - b.block || a.index - b.index).slice(-40);
  const gap = Math.min(1400, 9000 / Math.max(1, order.length));
  const top = biggest(order, 1)[0] || order[0];
  let shownAt = 0;
  order.forEach((m, i) => queueTimers.push(setTimeout(() => {
    if (document.hidden || replay) return;
    scene?.fire(m);
    sound.play(m.kind, toNumber(m.amount) >= 1e7);
    // Keep each sentence up long enough to read, and give the biggest one the last word.
    if (m === top || performance.now() - shownAt > 2600) { if (!shownAt || m === top || !order.slice(0, i).includes(top)) { say(m, 'Just now'); shownAt = performance.now(); } }
  }, i * gap)));
}

function take(res) {
  const events = decodeLogs(res.logs, res.head, res.headTs);
  const oldest = res.head - SPAN + 1;
  state.events = replaceFrom(state.events, events, res.from, oldest);
  state.head = res.head; state.headTs = res.headTs; state.from = oldest;
}

async function loadLive() {
  const res = await chain.since({ span: SPAN });
  const first = state.mode !== 'live';
  state.events = []; take(res); state.mode = 'live'; fails = 0;
  state.moves = toMoves(state.events);
  state.seen = new Set(state.moves.map((m) => m.id));
  showHeadline(); showStatus(); drawList();
  return first;
}

let polling = true; // boot holds it until the first read is over
async function poll() {
  clearTimeout(pollTimer);
  if (document.hidden || polling) return; // picked up again when the tab is looked at
  polling = true;
  try {
    if (state.mode !== 'live' || !state.head) {
      await loadLive();
      clearQueue(); stopReplay();
      refresh(); playDay(9);
    } else {
      const behind = Date.now() / 1000 - state.headTs > SPAN * 12;
      if (behind) { await loadLive(); refresh(); }
      else {
        const res = await chain.since({ from: state.head - 5 });
        if (res.head >= state.head) {
          take(res); fails = 0;
          state.moves = toMoves(state.events);
          const fresh = state.moves.filter((m) => !state.seen.has(m.id));
          state.seen = new Set(state.moves.map((m) => m.id));
          refresh();
          if (fresh.length) announce(fresh);
        }
      }
    }
  } catch {
    fails++;
  }
  polling = false;
  showStatus();
  pollTimer = setTimeout(poll, fails ? Math.min(60000, 6000 * fails) : 9000);
}

async function loadSaved() {
  const res = await (await fetch(new URL('../data/snapshot.json', import.meta.url))).json();
  if (state.mode === 'live') return;
  const events = decodeLogs(res.logs, res.head, res.headTs);
  state.events = events; state.head = res.head; state.headTs = res.headTs; state.from = res.from;
  state.mode = 'saved';
  state.savedAt = new Date(res.headTs * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  state.savedSupply = res.supply;
  showHeadline(); showStatus(); refresh();
}

// ---------- check the math ----------
async function checkMath() {
  const box = $('math'), button = $('check');
  if (!state.head) return;
  button.disabled = true;
  const events = state.events, start = state.from - 1, end = state.head, saved = state.mode === 'saved';
  box.replaceChildren(el('p', {}, 'Asking a node for both totals…'));
  try {
    let supply;
    if (saved) {
      const s = state.savedSupply;
      supply = { source: s.source + ', saved with the copy', USDC: { start: BigInt(s.USDC.start), end: BigInt(s.USDC.end) }, USDT: { start: BigInt(s.USDT.start), end: BigInt(s.USDT.end) } };
    } else supply = await chain.supply(start, end);
    const cards = ['USDC', 'USDT'].map((token) => {
      const r = reconcile(supply[token].start, supply[token].end, events, token);
      const line = (k, v) => el('div', {}, el('dt', {}, k), el('dd', {}, v));
      return el('article', { class: r.diff === 0n ? 'ok' : 'bad' },
        el('h3', {}, token + (r.diff === 0n ? ' adds up ✓' : ' does not add up')),
        el('dl', {},
          line('Total at block ' + num(start), full(r.start, 2)),
          line('+ printed and arrived', full(r.added, 2)),
          line('− burned, destroyed and left', full(r.removed, 2)),
          line('Total at block ' + num(end), full(r.end, 2)),
          line('Difference', full(r.diff, 6))));
    });
    box.replaceChildren(...cards, el('p', { class: 'fine' }, 'Totals from the token contracts, via ' + supply.source + '.'));
  } catch {
    box.replaceChildren(el('p', {}, 'No node would give the old total just now. Try again in a minute.'));
  }
  button.disabled = false;
}

// ---------- the card ----------
function closeCard() { $('card').hidden = true; selected = null; document.body.classList.remove('carded'); if (location.search) history.replaceState(null, '', location.pathname); }
function card(kind, title, ...nodes) {
  const c = $('card');
  c.dataset.kind = kind || '';
  $('card-title').textContent = title;
  $('card-body').replaceChildren(...nodes.filter(Boolean));
  c.hidden = false; c.scrollTop = 0;
  document.body.classList.add('carded');
}
const row = (k, v) => el('div', {}, el('dt', {}, k), el('dd', {}, v));
const out = (href, text) => el('a', { href, target: '_blank', rel: 'noopener' }, text);

async function open(move, { focus = false } = {}) {
  selected = move;
  const fee = el('span', {}, 'reading…');
  const list = biggest(state.moves, 40);
  const at = list.findIndex((m) => m.id === move.id);
  const step = (d) => open(list[(at + d + list.length) % list.length], { focus: false }) && scene?.fire(list[(at + d + list.length) % list.length]);
  const amount = sign(move.kind) ? exact(move.amount) + ' ' + move.token : move.token;
  card(move.kind, LABEL[move.kind] + (sign(move.kind) ? ' ' + short(move.amount) : '') + ' ' + move.token,
    el('p', { class: 'lead' }, sentence(move)),
    el('dl', {},
      sign(move.kind) ? row('Amount', amount) : null,
      row('When', dayTime(move.ts)),
      row('Block', num(move.block)),
      row('Network fee', fee),
      move.who ? row(move.kind === 'print' || move.kind === 'in' ? 'To' : 'Address', out('https://etherscan.io/address/' + move.who, shortAddr(move.who))) : null),
    el('p', { class: 'actions' },
      el('a', { class: 'btn main', href: txUrl(move.tx), target: '_blank', rel: 'noopener' }, 'See it on Etherscan'),
      el('button', { type: 'button', class: 'btn', onclick: () => share(move) }, 'Share'),
      at >= 0 && list.length > 1 ? el('button', { type: 'button', class: 'btn', onclick: () => step(1) }, 'Next biggest') : null));
  history.replaceState(null, '', '?tx=' + move.tx);
  if (focus) $('card-close').focus();
  try {
    const r = await chain.receipt(move.tx);
    const wei = BigInt(r.gasUsed) * BigInt(r.effectiveGasPrice) + (r.blobGasUsed ? BigInt(r.blobGasUsed) * BigInt(r.blobGasPrice) : 0n);
    const eth = Number(wei) / 1e18;
    fee.textContent = (eth < 0.000001 ? eth.toExponential(2) : eth.toFixed(6)) + ' ETH for the whole transaction';
  } catch { fee.textContent = 'could not be read right now'; }
}

function openMachine(kind) {
  const t = totals(state.moves);
  const span = state.mode === 'saved' ? 'in the saved hour' : 'in the last 24 hours';
  const info = {
    print: ['The press', 'New tokens. Circle or Tether creates them on Ethereum, normally when someone hands them dollars. This page sees the tokens, not the bank.', 'Printed ' + span + ': ' + full(t.print) + '.', (m) => m.kind === 'print'],
    burn: ['The furnace', 'Tokens being destroyed for good, normally because someone cashed out.', 'Burned or destroyed ' + span + ': ' + full(t.burn + t.destroy) + '.', (m) => m.kind === 'burn' || m.kind === 'destroy'],
    in: ['The bridge', 'USDC changing chains through Circle’s own contracts. It is burned on one chain and printed on the other, so it is not new money.', 'Arrived ' + span + ': ' + full(t.in) + '. Left: ' + full(t.out) + '.', (m) => m.kind === 'in' || m.kind === 'out'],
  }[kind];
  const top = biggest(state.moves.filter(info[3]), 1)[0];
  selected = null;
  card(kind, info[0], el('p', { class: 'lead' }, info[1]), el('p', {}, info[2]),
    kind === 'in' ? null : el('p', {}, 'That is a gross amount. An issuer can print and burn through its own accounts, so the net change is what matters for supply. ' + netLine(t)),
    top ? el('p', { class: 'actions' }, el('button', { type: 'button', class: 'btn main', onclick: () => { open(top, { focus: true }); scene?.fire(top); } }, 'Show the biggest one')) : el('p', {}, 'None ' + span + '.'));
}

function openHour(i) {
  const b = hourly(state.moves, state.headTs)[i];
  const inside = movers(state.moves).filter((m) => m.ts > b.from && m.ts <= b.from + 3600);
  const top = biggest(inside, 1)[0];
  selected = null;
  card('', clockTime(b.from) + ' to ' + clockTime(b.from + 3600),
    el('p', { class: 'lead' }, full(b.up) + ' printed or arrived. ' + full(b.down) + ' burned or left.'),
    el('p', {}, plural(inside.length, 'move') + ' in this hour.' + (state.mode === 'saved' ? ' The saved copy only holds one hour.' : '')),
    top ? el('p', { class: 'actions' }, el('button', { type: 'button', class: 'btn main', onclick: () => { open(top, { focus: true }); scene?.fire(top); } }, 'Show the biggest one')) : null);
}

async function lookUp(raw) {
  const text = String(raw).trim();
  const hash = text.match(/0x[0-9a-fA-F]{64}/)?.[0]?.toLowerCase();
  const block = !hash && /^(https?:\/\/(www\.)?etherscan\.io\/block\/)?#?[\d,. ]{1,12}$/.test(text) ? Number(text.replace(/^.*block\//, '').replace(/\D/g, '')) : null;
  toStage();
  if (!hash && !(block >= 0 && block !== null)) return card('', 'That doesn’t look right', el('p', { class: 'lead' }, 'Paste a block number, a transaction hash (0x and 64 characters) or an Etherscan link to one.'));
  selected = null;
  card('', 'Looking…', el('p', {}, hash ? shortAddr(hash) : 'Block ' + num(block)));
  try {
    if (hash) {
      const r = await chain.receipt(hash);
      if (!r) return card('', 'Not found', el('p', { class: 'lead' }, 'The nodes don’t know this transaction on Ethereum. It may still be waiting, or be on another chain.'), el('p', {}, out(txUrl(hash), 'Check on Etherscan')));
      if (r.status === '0x0') return card('', 'It failed', el('p', { class: 'lead' }, 'This transaction failed, so nothing was printed or burned.'), el('p', {}, out(txUrl(hash), 'See it on Etherscan')));
      const ts = await chain.txTime(Number(r.blockNumber));
      const found = toMoves(decodeLogs(r.logs.map((l) => ({ ...l, blockTimestamp: '0x' + ts.toString(16) })), Number(r.blockNumber), ts));
      if (!found.length) return card('', 'Nothing printed here', el('p', { class: 'lead' }, 'This transaction didn’t print, burn, bridge or freeze any USDC or USDT.'), el('p', {}, out(txUrl(hash), 'See it on Etherscan')));
      found.forEach((m) => scene?.fire(m));
      say(found[0], 'You looked up');
      if (found.length === 1) return open(found[0]);
      return showMany('This transaction did ' + found.length + ' things', found);
    }
    const res = await chain.block(block);
    if (res.future) return card('', 'Not yet', el('p', { class: 'lead' }, 'Block ' + num(block) + ' hasn’t happened. The newest is ' + num(res.head) + '.'));
    const found = toMoves(decodeLogs(res.logs.map((l) => ({ ...l, blockTimestamp: '0x' + res.ts.toString(16) })), block, res.ts));
    history.replaceState(null, '', '?block=' + block);
    found.slice(0, 40).forEach((m) => scene?.fire(m));
    if (!found.length) return card('', 'Block ' + num(block), el('p', { class: 'lead' }, 'Quiet block: no USDC or USDT was printed, burned, bridged or frozen.'), el('p', {}, out('https://etherscan.io/block/' + block, 'See the block on Etherscan')));
    showMany('Block ' + num(block) + ' · ' + dayTime(res.ts), found);
  } catch {
    card('', 'No answer', el('p', { class: 'lead' }, 'None of the public nodes answered for that just now. Try again in a minute.'));
  }
}
function showMany(title, found) {
  card('', title, el('ul', { class: 'mini' }, ...found.slice(0, 60).map((m) => el('li', {}, el('button', { type: 'button', class: 'row', 'data-kind': m.kind, onclick: () => open(m, { focus: true }) }, el('b', {}, LABEL[m.kind] + ' ' + (sign(m.kind) ? short(m.amount) + ' ' : '') + m.token), el('span', {}, sentence(m)))))));
}

// ---------- sharing ----------
function toast(text) {
  const t = $('toast');
  t.textContent = text; t.classList.add('on');
  clearTimeout(toast.timer); toast.timer = setTimeout(() => t.classList.remove('on'), 2600);
}
async function share(move) {
  const url = location.origin + location.pathname + (move ? '?tx=' + move.tx : location.search);
  const text = move ? sentence(move) : 'Watch Ethereum’s digital dollars get printed, live.';
  try {
    if (navigator.share && matchMedia('(pointer: coarse)').matches) return await navigator.share({ title: 'BRRR', text, url });
    await navigator.clipboard.writeText(url);
    toast('Link copied');
  } catch (e) {
    if (e?.name !== 'AbortError') card('', 'Copy this link', el('p', { class: 'link' }, url));
  }
}

function savePicture() {
  const source = $('gl');
  scene.render();
  const c = document.createElement('canvas');
  c.width = source.width; c.height = source.height;
  const g = c.getContext('2d');
  g.drawImage(source, 0, 0);
  const u = Math.max(c.width, c.height * 0.8) / 100;
  const t = totals(state.moves);
  const line = (text, y, size, color, weight = 800) => {
    g.font = weight + ' ' + size + 'px Bricolage, system-ui, sans-serif';
    g.textAlign = 'center'; g.fillStyle = color; g.shadowColor = '#000'; g.shadowBlur = size * 0.3;
    g.fillText(text, c.width / 2, y, c.width * 0.94);
  };
  const a = Math.min(u * 2.2, c.width * 0.045);
  line('BRRR · ' + (state.mode === 'saved' ? 'one saved hour' : 'last 24 hours') + ' on Ethereum', a * 1.8, a, '#9fb0da', 700);
  line(full(t.print), a * 4.4, a * 2.4, '#4dff9a');
  line('digital dollars printed (USDC + USDT)', a * 5.9, a * 0.9, '#ffffff', 700);
  line('Burned ' + short(t.burn + t.destroy) + ' · Arrived ' + short(t.in) + ' · Left ' + short(t.out), c.height - a * 2.4, a, '#ffffff', 700);
  line('Up to block ' + num(state.head) + ' · ' + dayTime(state.headTs), c.height - a, a * 0.7, '#9fb0da', 700);
  c.toBlob((blob) => {
    if (!blob) return toast('Could not make the picture');
    const a2 = el('a', { href: URL.createObjectURL(blob), download: 'brrr-block-' + state.head + '.png' });
    document.body.append(a2); a2.click(); a2.remove();
    setTimeout(() => URL.revokeObjectURL(a2.href), 4000);
    toast('Picture saved');
  }, 'image/png');
}

// ---------- 3D ----------
function insets() {
  const stage = $('stage').getBoundingClientRect();
  const top = $('score').getBoundingClientRect().bottom - stage.top;
  const bottom = stage.bottom - $('dock').getBoundingClientRect().top;
  return [stage.width, stage.height, Math.max(0, top), Math.max(0, bottom)];
}

async function start3d() {
  const canvas = $('gl');
  try {
    const probe = document.createElement('canvas');
    const gl = probe.getContext('webgl2');
    if (!gl) throw new Error('no webgl2');
    const { createScene } = await import('./scene.js');
    await Promise.race([document.fonts.load('800 100px Bricolage'), new Promise((r) => setTimeout(r, 1500))]).catch(() => {});
    scene = createScene(canvas, { reduced, quality: params.get('q') || 'auto' });
  } catch (e) {
    console.info('3D is off:', e.message);
    document.body.classList.add('no3d');
    return;
  }
  scene.resize(...insets());
  let pending = 0;
  new ResizeObserver(() => { cancelAnimationFrame(pending); pending = requestAnimationFrame(() => scene.resize(...insets())); }).observe($('stage'));
  let onScreen = true;
  const run = () => (onScreen && !document.hidden && !reduced ? scene.start() : scene.stop());
  new IntersectionObserver(([e]) => { onScreen = e.isIntersecting; run(); }).observe($('stage'));
  document.addEventListener('visibilitychange', run);
  run();

  // With reduced motion nothing moves by itself; draw when something changes.
  if (reduced) setInterval(() => !document.hidden && onScreen && scene.render(), 1000);

  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); scene.stop(); toast('Graphics paused by the browser'); });
  canvas.addEventListener('webglcontextrestored', () => { run(); scene.render(); });

  let down = null, tapped = false;
  const pointers = new Map();
  canvas.addEventListener('pointerdown', (e) => {
    pointers.set(e.pointerId, e);
    down = { x: e.clientX, y: e.clientY, lx: e.clientX, ly: e.clientY, moved: false };
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!down || !pointers.has(e.pointerId)) return;
    if (pointers.size === 2) {
      const other = [...pointers.values()].find((p) => p.pointerId !== e.pointerId);
      const before = Math.hypot(pointers.get(e.pointerId).clientX - other.clientX, pointers.get(e.pointerId).clientY - other.clientY);
      const after = Math.hypot(e.clientX - other.clientX, e.clientY - other.clientY);
      if (after > 0) scene.zoomBy(before / after);
      pointers.set(e.pointerId, e); down.moved = true; return;
    }
    pointers.set(e.pointerId, e);
    if (Math.hypot(e.clientX - down.x, e.clientY - down.y) > 8) down.moved = true;
    if (down.moved) scene.orbit(e.clientX - down.lx, e.pointerType === 'mouse' ? e.clientY - down.ly : 0);
    down.lx = e.clientX; down.ly = e.clientY;
  });
  const up = (e) => {
    const was = down; pointers.delete(e.pointerId); if (!pointers.size) down = null;
    tapped = e.type === 'pointerup' && !!was && !was.moved;
  };
  // Act on the click, not the pointer lifting: on touch screens the click arrives afterwards and
  // would otherwise land on whatever button the new card had just put under the finger.
  const choose = (e) => {
    if (!tapped) return;
    tapped = false;
    const r = canvas.getBoundingClientRect();
    const hit = scene.pickAt(e.clientX - r.left, e.clientY - r.top);
    if (!hit) return closeCard();
    if (hit.type === 'move') open(hit.move);
    else if (hit.type === 'hour') openHour(hit.i);
    else openMachine(hit.kind);
  };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('click', choose);
  // Plain scrolling keeps scrolling the page; Ctrl or pinch zooms the room.
  canvas.addEventListener('wheel', (e) => { if (!e.ctrlKey) return; e.preventDefault(); scene.zoomBy(Math.exp(e.deltaY * 0.01)); }, { passive: false });
}

// ---------- buttons and keys ----------
function wire() {
  $('card-close').addEventListener('click', closeCard);
  $('ticker').addEventListener('click', () => tickerMove && open(tickerMove, { focus: true }));
  $('replay').addEventListener('click', () => { if (replay) return stopReplay(); closeCard(); clearQueue(); if (reduced) return toast('Motion is turned off on this device'); playDay(40); });
  let n = -1;
  $('big').addEventListener('click', () => {
    const top = biggest(state.moves, 10);
    if (!top.length) return toast('Still reading Ethereum');
    stopReplay();
    const m = top[(n = (n + 1) % top.length)];
    say(m, '#' + (n + 1) + ' biggest');
    scene?.fire(m); open(m); sound.play(m.kind, true);
  });
  $('share').addEventListener('click', () => share(selected));
  $('photo').addEventListener('click', () => (scene && state.head ? savePicture() : toast('No picture yet')));
  $('sound').addEventListener('click', () => {
    const on = sound.toggle();
    $('sound').setAttribute('aria-pressed', String(on));
    $('sound').textContent = on ? 'Sound on' : 'Sound off';
    if (on) sound.play('print', true);
  });
  $('find').addEventListener('click', () => { const f = $('finder'); f.hidden = !f.hidden; if (!f.hidden) { closeCard(); $('q').focus(); } });
  for (const form of [$('finder'), $('finder2')]) form.addEventListener('submit', (e) => { e.preventDefault(); const q = form.querySelector('input').value; if (form.id === 'finder') form.hidden = true; lookUp(q); });
  $('check').addEventListener('click', checkMath);
  new IntersectionObserver(([e], o) => { if (e.isIntersecting && state.head) { o.disconnect(); checkMath(); } }).observe($('math'));
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { closeCard(); $('finder').hidden = true; }
    if (/INPUT|TEXTAREA/.test(document.activeElement?.tagName) || !scene || window.scrollY > 80) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { scene.orbit(e.key === 'ArrowLeft' ? 30 : -30, 0); e.preventDefault(); }
    if (e.key === '+' || e.key === '=') scene.zoomBy(0.9);
    if (e.key === '-') scene.zoomBy(1.1);
    if (e.key === '0') scene.resetView();
  });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { clearQueue(); stopReplay(); clearTimeout(pollTimer); } else poll(); });
  window.addEventListener('online', () => poll());
  window.addEventListener('offline', showStatus);
  setInterval(showStatus, 5000);
}

async function boot() {
  wire();
  showStatus();
  const live = loadLive();
  live.catch(() => {}); // handled below; this only stops an early "unhandled" report
  await start3d();
  if (document.body.classList.contains('no3d')) $('say').textContent = '3D isn’t available here, so here are the numbers.';
  // If the chain is slow to answer, run the saved hour meanwhile, clearly labelled.
  const slow = setTimeout(() => loadSaved().then(() => { if (state.mode === 'saved') { scene?.playIntro(); playDay(14, { opening: true }); } }).catch(() => {}), 3500);
  const wanted = params.get('tx') || params.get('block');
  try {
    await live;
    clearTimeout(slow);
    stopReplay();
    refresh({ counters: false });
    if (wanted) { refresh(); scene?.setPile(biggest(state.moves, 80).filter((m) => sign(m.kind) > 0n)); say(biggest(state.moves, 1)[0], 'Biggest of the day'); }
    else { scene?.playIntro(); playDay(11, { opening: true }); }
  } catch {
    clearTimeout(slow);
    fails = 2;
    try {
      await loadSaved();
      scene?.playIntro(); playDay(14, { opening: true });
    } catch { say(null, 'Couldn’t reach Ethereum or the saved copy. Trying again.'); }
  }
  showStatus();
  polling = false;
  pollTimer = setTimeout(poll, fails ? 6000 : 9000);
  if (wanted) lookUp(wanted);
}

window.__brrr = { state, stats: () => scene?.stats(), screenOf: (k) => scene?.screenOf(k), lookUp };
boot();

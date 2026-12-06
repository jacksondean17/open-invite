// Empirical probe: which public Nostr relays accept and serve kind 30078 events
// from a brand-new keypair. All event content is random bytes.
//
//   node scripts/probe-relays.mjs                 -> full probe, human table on stderr, JSON on stdout
//   node scripts/probe-relays.mjs --requery f.json -> re-query events from an earlier run (persistence / expiration)
import { generateSecretKey, getPublicKey, finalizeEvent, verifyEvent } from 'nostr-tools/pure';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';

const RELAYS = [
  'wss://relay.damus.io', 'wss://nos.lol', 'wss://relay.primal.net', 'wss://relay.nostr.band',
  'wss://nostr.mom', 'wss://relay.snort.social', 'wss://offchain.pub', 'wss://nostr.wine',
  'wss://relay.nostr.net', 'wss://nostr-pub.wellorder.net', 'wss://relay.mostr.pub',
  'wss://purplerelay.com', 'wss://nostr.oxtr.dev', 'wss://relay.nostr.bg', 'wss://nostr.fmt.wiz.biz',
  'wss://relay.nsec.app', 'wss://nostr.bitcoiner.social', 'wss://relay.0xchat.com',
  'wss://bucket.coracle.social', 'wss://relay.fountain.fm',
  // extras
  'wss://relay.ditto.pub', 'wss://nostr.einundzwanzig.space', 'wss://relay.nostr.wirednet.jp',
  'wss://relay.coinos.io', 'wss://nostr.data.haus', 'wss://yabu.me', 'wss://relay.noswhere.com',
  'wss://nostr.land',
];

const CONNECT_TIMEOUT = 8000, OP_TIMEOUT = 8000, RELAY_BUDGET = 90000;
const hex = (n) => randomBytes(n).toString('hex');
const b64 = (n) => randomBytes(n).toString('base64');
const now = () => Math.floor(Date.now() / 1000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

class Conn {
  constructor(url) { this.url = url; this.oks = new Map(); this.subs = new Map(); this.notices = []; this.auth = null; this.closedInfo = null; }
  open() {
    return new Promise((resolve, reject) => {
      const t0 = Date.now();
      let done = false;
      const ws = (this.ws = new WebSocket(this.url));
      const timer = setTimeout(() => { if (!done) { done = true; try { ws.close(); } catch {} reject(new Error('connect timeout')); } }, CONNECT_TIMEOUT);
      ws.onopen = () => { if (done) return; done = true; clearTimeout(timer); resolve(Date.now() - t0); };
      ws.onerror = (e) => { if (done) return; done = true; clearTimeout(timer); reject(new Error('ws error: ' + (e?.message || e?.error?.message || 'unknown'))); };
      ws.onclose = (e) => {
        this.closedInfo = { code: e.code, reason: e.reason };
        for (const [, p] of this.oks) p({ ok: null, msg: `socket closed (${e.code} ${e.reason})` });
        for (const [, s] of this.subs) s.onDone?.(`socket closed (${e.code} ${e.reason})`);
      };
      ws.onmessage = (m) => {
        let d; try { d = JSON.parse(typeof m.data === 'string' ? m.data : m.data.toString()); } catch { return; }
        if (!Array.isArray(d)) return;
        if (d[0] === 'OK') { const p = this.oks.get(d[1]); if (p) { this.oks.delete(d[1]); p({ ok: d[2], msg: d[3] ?? '' }); } }
        else if (d[0] === 'EVENT') { const s = this.subs.get(d[1]); if (s) { s.events.push(d[2]); s.onEvent?.(d[2]); } }
        else if (d[0] === 'EOSE') { const s = this.subs.get(d[1]); if (s) { s.eose = true; s.onDone?.(null); } }
        else if (d[0] === 'CLOSED') { const s = this.subs.get(d[1]); if (s) { s.closed = d[2] ?? ''; s.onDone?.('CLOSED: ' + s.closed); } }
        else if (d[0] === 'NOTICE') this.notices.push(String(d[1]));
        else if (d[0] === 'AUTH') this.auth = d[1];
      };
    });
  }
  alive() { return this.ws && this.ws.readyState === 1; }
  publish(ev) {
    const t0 = Date.now();
    if (!this.alive()) return Promise.resolve({ ok: null, msg: 'socket not open', ms: 0 });
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.oks.delete(ev.id); resolve({ ok: null, msg: 'no OK within timeout', ms: Date.now() - t0 }); }, OP_TIMEOUT);
      this.oks.set(ev.id, (r) => { clearTimeout(timer); resolve({ ...r, ms: Date.now() - t0 }); });
      try { this.ws.send(JSON.stringify(['EVENT', ev])); } catch (e) { clearTimeout(timer); this.oks.delete(ev.id); resolve({ ok: null, msg: 'send failed: ' + e.message, ms: 0 }); }
    });
  }
  // one-shot query: resolves at EOSE / CLOSED / timeout
  query(filter) {
    const t0 = Date.now(); const id = hex(8);
    if (!this.alive()) return Promise.resolve({ events: [], eose: false, err: 'socket not open', ms: 0 });
    return new Promise((resolve) => {
      const s = { events: [], eose: false };
      const fin = (err) => { clearTimeout(timer); this.subs.delete(id); try { this.ws.send(JSON.stringify(['CLOSE', id])); } catch {} resolve({ events: s.events, eose: s.eose, err, ms: Date.now() - t0 }); };
      const timer = setTimeout(() => fin('no EOSE within timeout'), OP_TIMEOUT);
      s.onDone = fin; this.subs.set(id, s);
      this.ws.send(JSON.stringify(['REQ', id, filter]));
    });
  }
  // live sub: resolves after EOSE with handle to wait for a specific event id
  async live(filter) {
    const id = hex(8); const s = { events: [], eose: false };
    if (!this.alive()) return { err: 'socket not open' };
    const err = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve('no EOSE within timeout'), OP_TIMEOUT);
      s.onDone = (e) => { clearTimeout(timer); resolve(e); };
      this.subs.set(id, s);
      this.ws.send(JSON.stringify(['REQ', id, filter]));
    });
    s.onDone = null;
    return {
      err, eose: s.eose,
      waitFor: (evId, ms) => new Promise((resolve) => {
        const t0 = Date.now();
        if (s.events.some((e) => e.id === evId)) return resolve({ got: true, ms: 0 });
        const timer = setTimeout(() => { s.onEvent = null; resolve({ got: false, ms }); }, ms);
        s.onEvent = (e) => { if (e.id === evId) { clearTimeout(timer); s.onEvent = null; resolve({ got: true, ms: Date.now() - t0 }); } };
        s.onDone = (e) => { if (e) { clearTimeout(timer); resolve({ got: false, ms: Date.now() - t0, err: e }); } };
      }),
      close: () => { this.subs.delete(id); try { this.ws.send(JSON.stringify(['CLOSE', id])); } catch {} },
    };
  }
  close() { try { this.ws.close(); } catch {} }
}

const intact = (sent, got) => !!got && got.id === sent.id && got.content === sent.content &&
  JSON.stringify(got.tags) === JSON.stringify(sent.tags) && got.sig === sent.sig && verifyEvent({ ...got });

async function probe(url) {
  const r = { relay: url, connect: false, notes: [] };
  const sk = generateSecretKey(); const pk = getPublicKey(sk);
  const t = hex(32), tShort = hex(32), d1 = hex(16) + ':test', d2 = hex(16) + ':test', d3 = hex(16) + ':test', d4 = hex(16) + ':test';
  const base = now();
  const exp = String(base + 3600);
  const mk = (kind, tags, content, created_at) => finalizeEvent({ kind, tags, content, created_at }, sk);
  r.pubkey = pk; r.t = t; r.tShort = tShort;
  const a = new Conn(url); let b;
  try {
    try { r.connectMs = await a.open(); r.connect = true; } catch (e) { r.connectErr = e.message; return r; }
    await sleep(300); // let any AUTH challenge / NOTICE arrive
    if (a.auth) r.authChallenge = true;

    // 2. small event
    const ev1 = mk(30078, [['d', d1], ['t', t], ['expiration', exp]], b64(768), base - 3);
    r.small = await a.publish(ev1);
    // 3. ~40 KB event
    const ev2 = mk(30078, [['d', d2], ['t', t], ['expiration', exp]], b64(30000), base - 3);
    r.big = await a.publish(ev2);
    r.bigBytes = JSON.stringify(['EVENT', ev2]).length;
    // extra: short-expiration event under a separate t tag (checked later with --requery)
    const ev4 = mk(30078, [['d', d4], ['t', tShort], ['expiration', String(now() + 30)]], b64(96), now() - 1);
    r.shortExp = await a.publish(ev4);
    r.shortExpAt = Number(ev4.tags[2][1]);

    // 4. query by #t
    const filter = { kinds: [30078], '#t': [t] };
    let q = await a.query(filter);
    const find = (q, ev) => q.events.find((e) => e.id === ev.id);
    r.query = { eose: q.eose, err: q.err, ms: q.ms, n: q.events.length, gotSmall: !!find(q, ev1), gotBig: !!find(q, ev2),
      smallIntact: intact(ev1, find(q, ev1)), bigIntact: intact(ev2, find(q, ev2)) };
    if ((r.small.ok && !r.query.gotSmall) || (r.big.ok && !r.query.gotBig)) {
      // retry once after a pause to distinguish index lag from silent drop
      await sleep(2000); const q2 = await a.query(filter);
      r.queryRetry = { eose: q2.eose, err: q2.err, ms: q2.ms, n: q2.events.length, gotSmall: !!find(q2, ev1), gotBig: !!find(q2, ev2) };
    }
    // also query by author + #d (alternate lookup path)
    const qa = await a.query({ kinds: [30078], authors: [pk], '#d': [d1, d2] });
    r.queryByAuthorD = { eose: qa.eose, err: qa.err, ms: qa.ms, gotSmall: !!find(qa, ev1), gotBig: !!find(qa, ev2) };

    // 5. replacement
    const ev1b = mk(30078, [['d', d1], ['t', t], ['expiration', exp]], b64(768), ev1.created_at + 1);
    r.replPub = await a.publish(ev1b);
    await sleep(500);
    q = await a.query(filter);
    r.repl = { eose: q.eose, err: q.err, ms: q.ms, gotNew: !!find(q, ev1b), gotOld: !!find(q, ev1), n: q.events.length };
    r.repl.works = r.repl.gotNew && !r.repl.gotOld;

    // 6. live subscription; publish from a second connection
    const live = await a.live(filter);
    if (live.err) r.live = { works: false, err: live.err };
    else {
      const ev3 = mk(30078, [['d', d3], ['t', t], ['expiration', exp]], b64(768), now());
      b = new Conn(url); let pubConn = b, via = 'second connection';
      try { await b.open(); } catch (e) { pubConn = a; via = 'same connection (2nd connect failed: ' + e.message + ')'; }
      const w = live.waitFor(ev3.id, 6000);
      const p3 = await pubConn.publish(ev3);
      const got = await w;
      r.live = { works: got.got, ms: got.ms, err: got.err, pub: p3, via };
      live.close();
    }

    // 7. NIP-09 deletion of the big event
    const del = mk(5, [['a', `30078:${pk}:${d2}`], ['k', '30078']], '', now());
    r.delPub = await a.publish(del);
    await sleep(1000);
    q = await a.query(filter);
    r.del = { eose: q.eose, err: q.err, stillServed: !!find(q, ev2), n: q.events.length };
    r.del.honored = r.delPub.ok === true && q.eose && !r.del.stillServed && r.big.ok === true && r.query.gotBig;
    r.ids = { ev1: ev1.id, ev1b: ev1b.id, ev2: ev2.id, ev4: ev4.id };
  } catch (e) { r.notes.push('exception: ' + e.message); }
  finally {
    r.notices = [...a.notices, ...(b ? b.notices : [])];
    if (a.auth) r.authChallenge = true;
    if (a.closedInfo) r.closedDuringProbe = a.closedInfo;
    a.close(); b?.close();
  }
  return r;
}

async function requery(file) {
  const prev = JSON.parse(readFileSync(file, 'utf8'));
  const out = await Promise.all(prev.results.filter((p) => p.connect && p.ids).map(async (p) => {
    const o = { relay: p.relay }; const c = new Conn(p.relay);
    try { await c.open(); } catch (e) { o.err = e.message; return o; }
    const q = await c.query({ kinds: [30078], '#t': [p.t] });
    const ids = q.events.map((e) => e.id);
    o.main = { eose: q.eose, err: q.err, n: ids.length, ev1b: ids.includes(p.ids.ev1b), ev1Old: ids.includes(p.ids.ev1), ev2Deleted: ids.includes(p.ids.ev2) };
    const q2 = await c.query({ kinds: [30078], '#t': [p.tShort] });
    o.shortExp = { accepted: p.shortExp?.ok, secondsPastExpiry: now() - p.shortExpAt, stillServed: q2.events.some((e) => e.id === p.ids.ev4), eose: q2.eose };
    c.close(); return o;
  }));
  console.log(JSON.stringify({ at: new Date().toISOString(), requeryOf: prev.at, results: out }, null, 1));
}

const yn = (v) => (v === true ? 'yes' : v === false ? 'NO' : '-');
async function main() {
  const i = process.argv.indexOf('--requery');
  if (i > 0) return requery(process.argv[i + 1]);
  const started = new Date().toISOString();
  const results = await Promise.all(RELAYS.map((u) => Promise.race([
    probe(u),
    sleep(RELAY_BUDGET).then(() => ({ relay: u, connect: null, notes: ['relay budget exceeded'] })),
  ])));
  const line = (c) => c.join(' | ');
  console.error(line(['relay'.padEnd(34), 'conn', 'small', '40KB', 'q#t', 'repl', 'live', 'del', 'ms conn/pub/big/query/live']));
  for (const r of results) {
    console.error(line([r.relay.padEnd(34), yn(r.connect).padEnd(4), yn(r.small?.ok).padEnd(5), yn(r.big?.ok).padEnd(4),
      yn(r.query ? r.query.eose && r.query.gotSmall && r.query.gotBig : null).padEnd(3), yn(r.repl?.works).padEnd(4), yn(r.live?.works).padEnd(4), yn(r.del?.honored).padEnd(3),
      [r.connectMs, r.small?.ms, r.big?.ms, r.query?.ms, r.live?.ms].map((x) => x ?? '-').join('/')]));
    const msgs = [r.connectErr, r.small?.ok !== true && r.small?.msg && 'small: ' + r.small.msg, r.big?.ok !== true && r.big?.msg && 'big: ' + r.big.msg,
      r.replPub?.ok !== true && r.replPub?.msg && 'repl: ' + r.replPub.msg, r.delPub?.ok !== true && r.delPub?.msg && 'del: ' + r.delPub.msg,
      r.query?.err && 'query: ' + r.query.err, r.authChallenge && 'AUTH challenge sent', ...(r.notices || []).map((n) => 'NOTICE: ' + n), ...(r.notes || [])].filter(Boolean);
    if (msgs.length) console.error('    ' + msgs.join(' ; '));
  }
  console.log(JSON.stringify({ at: started, results }, null, 1));
  process.exit(0);
}
main();

// Online play, the connection part: browsers talk straight to each other (WebRTC). A small public
// introduction server (PeerJS) only helps them find one another by lobby code.
export const PROTOCOL = 1, MAX_PLAYERS = 4;
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; // no I, L, O, 0 or 1: they get misread
export const newCode = () => [...crypto.getRandomValues(new Uint32Array(5))].map(n => LETTERS[n % LETTERS.length]).join('');
export const cleanCode = s => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5);
// names come from other people: keep letters, digits and a little punctuation, so they are safe to show anywhere
export const cleanName = s => String(s || '').normalize('NFC').replace(/[^\p{L}\p{N} _.'-]/gu, '').replace(/'/g, '\u2019').replace(/\s+/g, ' ').trim().slice(0, 14);

const WHY = {
  'browser-incompatible': 'This browser does not support online play.',
  'peer-unavailable': 'No lobby with that code. It may have closed, or the host is not ready yet.',
  network: 'Lost contact with the lobby service.', 'server-error': 'The lobby service is not answering.', 'socket-error': 'The lobby service is not answering.', 'socket-closed': 'The lobby service is not answering.',
};
// on: { open(id), data(id, msg), close(id), error(text, fatal), ready() }; the host is id 0 to everyone
export class Link {
  constructor(on) { this.on = on; this.conns = new Map(); this.dead = false; this.next = 1; }
  async peer(id) {
    const { Peer } = await import('./lib/peerjs.min.js');
    const o = { debug: 0 }, test = new URLSearchParams(location.search).get('signal'); // tests run their own introduction server
    if (test && /^(localhost|127\.0\.0\.1)$/.test(location.hostname)) Object.assign(o, { host: 'localhost', port: +test, path: '/', secure: false, config: { iceServers: [] } });
    return id ? new Peer(id, o) : new Peer(o);
  }
  async host(code, tries = 0) {
    this.isHost = true;
    const p = this.p = await this.peer('lastlight-' + code); if (this.dead) return p.destroy();
    p.on('open', () => this.on.ready());
    p.on('connection', c => {
      const id = this.freeId();
      if (!id) { c.on('open', () => { c.send({ t: 'full' }); setTimeout(() => c.close(), 500); }); return; }
      this.adopt(c, id);
    });
    p.on('disconnected', () => { if (!this.dead && !p.destroyed) setTimeout(() => { try { p.reconnect(); } catch (e) { /* players already here stay connected */ } }, 3000); });
    p.on('error', e => {
      if (e.type === 'unavailable-id' && tries < 12) { p.destroy(); setTimeout(() => { if (!this.dead) this.host(code, tries + 1); }, 2500); return; } // after a restart the old name takes a moment to clear
      if (e.type !== 'peer-unavailable' && !p.open) this.on.error(WHY[e.type] || 'Could not open the lobby.', true);
    });
  }
  async join(code, tries = 0) {
    const p = this.p = await this.peer(); if (this.dead) return p.destroy();
    let opened = false;
    const again = why => { p.destroy(); if (this.dead || opened) return; if (tries < 8) { this.on.error(why + ' Trying again\u2026', false); setTimeout(() => { if (!this.dead) this.join(code, tries + 1); }, 3000); } else this.on.error(why, true); };
    p.on('open', () => {
      const c = p.connect('lastlight-' + code, { serialization: 'json', reliable: true });
      const late = setTimeout(() => { if (!opened) again('Could not reach the host. One of your networks may be blocking direct connections.'); }, 15000);
      c.on('open', () => { opened = true; clearTimeout(late); }); p.on('error', () => clearTimeout(late));
      this.adopt(c, 0);
    });
    p.on('error', e => { if (!opened) again(WHY[e.type] || 'Could not connect.'); });
  }
  freeId() { for (let i = 1; i < MAX_PLAYERS; i++) if (!this.conns.has(i)) return i; return 0; }
  adopt(c, id) {
    const e = { c, seen: performance.now(), open: false }; if (this.isHost) this.conns.set(id, e); // the seat is taken from the first knock
    const gone = () => { if (this.conns.get(id) !== e) return; this.conns.delete(id); clearInterval(e.beat); try { c.close(); } catch (x) { /* already closed */ } if (e.open || !this.isHost) this.on.close(id); };
    setTimeout(() => { if (!e.open) { if (this.isHost) gone(); } }, 20000);
    c.on('open', () => {
      e.open = true; e.seen = performance.now(); this.conns.set(id, e); this.on.open(id);
      e.beat = setInterval(() => { if (performance.now() - e.seen > 15000) gone(); else this.send(id, { t: '.' }); }, 2000);
    });
    c.on('data', m => { e.seen = performance.now(); if (m && typeof m === 'object' && m.t !== '.') this.on.data(id, m); });
    c.on('close', gone); c.on('error', gone);
  }
  send(id, m) { const e = this.conns.get(id); if (e && e.open) try { e.c.send(m); } catch (x) { /* closing */ } }
  // position updates are skipped for someone whose line is backed up; the next one replaces them anyway
  clear(id) { const e = this.conns.get(id); return !!e && e.open && (!e.c.dataChannel || e.c.dataChannel.bufferedAmount < 60000); }
  close() { this.dead = true; for (const [, e] of this.conns) { clearInterval(e.beat); try { e.c.close(); } catch (x) { /* already closed */ } } this.conns.clear(); if (this.p) this.p.destroy(); }
}

import { Peer, type DataConnection, type PeerOptions } from 'peerjs';
import type { PublicView } from './game';

// Star topology: every guest has one data channel, to the host.
// PeerJS' free cloud broker introduces the two; it never sees game data.

export type ToHost =
  | { t: 'hello'; token: string; name: string }
  | { t: 'place'; round: number; index: number }
  | { t: 'name'; round: number; title: string; artist: string }
  | { t: 'reveal'; round: number }
  | { t: 'judge'; round: number; what: 'title' | 'artist'; correct: boolean }
  | { t: 'year'; round: number; year: number }
  | { t: 'mic'; on: boolean }
  | { t: 'next'; round: number }
  | { t: 'ping' };
export type ToGuest = { t: 'state'; you: string; view: PublicView } | { t: 'pong' };

const env = import.meta.env;
const options: PeerOptions = env.VITE_PEER_HOST
  ? {
      host: env.VITE_PEER_HOST,
      port: Number(env.VITE_PEER_PORT || 443),
      path: env.VITE_PEER_PATH || '/',
      secure: env.VITE_PEER_SECURE !== 'false',
    }
  : {};

const peerId = (code: string) => `popster-poc-${code}`;
const PING_MS = 3000;
const TIMEOUT_MS = 10_000;

const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
export const newRoomCode = (): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(5)), (b) => LETTERS[b % LETTERS.length]).join('');

export interface HostEvents {
  message(token: string, msg: ToHost): void;
  online(token: string, online: boolean): void;
  status(message: string): void;
}

export class HostNet {
  private peer: Peer | null = null;
  private guests = new Map<string, { conn: DataConnection; seen: number }>();

  constructor(private code: string, private events: HostEvents) {
    this.open();
    setInterval(() => this.sweep(), PING_MS);
  }

  private open() {
    const peer = (this.peer = new Peer(peerId(this.code), options));
    peer.on('open', () => this.events.status(''));
    peer.on('connection', (conn) => this.accept(conn));
    peer.on('disconnected', () => {
      // Only the broker is gone; players already connected are unaffected.
      if (!peer.destroyed) setTimeout(() => { if (!peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000);
    });
    peer.on('error', (e) => {
      // After a reload the broker may hold on to our old id for a while.
      this.events.status(e.type === 'unavailable-id' ? 'Reopening the room…' : 'Can’t reach the connection service. Retrying…');
      if (peer.destroyed || e.type === 'unavailable-id') setTimeout(() => {
        if (this.peer !== peer) return;
        peer.destroy();
        this.open();
      }, 3000);
    });
  }

  private accept(conn: DataConnection) {
    let token = '';
    conn.on('data', (data) => {
      const msg = data as ToHost;
      if (!msg || typeof msg !== 'object') return;
      if (msg.t === 'hello') {
        if (token || typeof msg.token !== 'string' || !msg.token) return;
        token = msg.token;
        const old = this.guests.get(token);
        this.guests.set(token, { conn, seen: Date.now() });
        old?.conn.close();
        this.events.message(token, msg);
        return;
      }
      const guest = this.guests.get(token);
      if (guest?.conn !== conn) return;
      guest.seen = Date.now();
      if (msg.t === 'ping') conn.send({ t: 'pong' } satisfies ToGuest);
      else this.events.message(token, msg);
    });
    conn.on('close', () => { if (this.guests.get(token)?.conn === conn) this.drop(token); });
  }

  private sweep() {
    for (const [token, g] of this.guests) if (Date.now() - g.seen > TIMEOUT_MS) this.drop(token);
  }

  private drop(token: string) {
    const guest = this.guests.get(token);
    this.guests.delete(token);
    guest?.conn.close();
    this.events.online(token, false);
  }

  send(token: string, msg: ToGuest) {
    const conn = this.guests.get(token)?.conn;
    if (conn?.open) conn.send(msg);
  }
}

export interface GuestEvents {
  state(you: string, view: PublicView): void;
  connected(connected: boolean, problem?: string): void;
}

export class GuestNet {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private lastSeen = 0;
  private everIn = false;
  /** Why this attempt failed, if we know. */
  private problem: string | undefined;

  constructor(private code: string, private token: string, private name: string, private events: GuestEvents) {
    this.open();
    setInterval(() => this.check(), PING_MS);
    // Phones freeze the page when locked, so check as soon as we wake up.
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.check(); });
    window.addEventListener('online', () => this.open());
  }

  /** Always starts from scratch: simpler and safer than reviving a dead link. */
  private open() {
    this.peer?.destroy();
    this.conn = null;
    this.problem = undefined;
    this.lastSeen = Date.now();
    const peer = (this.peer = new Peer(options));
    peer.on('open', () => {
      if (this.peer !== peer || this.conn) return;
      const conn = (this.conn = peer.connect(peerId(this.code), { reliable: true }));
      conn.on('open', () => conn.send({ t: 'hello', token: this.token, name: this.name } satisfies ToHost));
      conn.on('data', (data) => {
        if (this.peer !== peer) return;
        this.lastSeen = Date.now();
        const msg = data as ToGuest;
        if (msg.t === 'state') {
          this.everIn = true;
          this.events.connected(true);
          this.events.state(msg.you, msg.view);
        }
      });
      conn.on('close', () => { if (this.peer === peer) this.events.connected(false); });
    });
    peer.on('error', (e) => {
      if (this.peer !== peer || this.conn?.open) return;
      if (e.type === 'peer-unavailable') this.problem = `Can’t find room ${this.code}. Check the code. Still trying…`;
      this.events.connected(false, this.problem);
    });
  }

  private check() {
    if (this.conn?.open) this.conn.send({ t: 'ping' } satisfies ToHost);
    if (Date.now() - this.lastSeen > TIMEOUT_MS) {
      // The room exists, but no way through to it was found.
      if (!this.everIn && this.conn && !this.conn.open) {
        this.problem ??= 'Can’t get through to the host. This network may be blocking it. Join the same Wi-Fi as the host, or switch to mobile data. Still trying…';
      }
      this.events.connected(false, this.problem);
      this.open();
    }
  }

  send(msg: ToHost) { if (this.conn?.open) this.conn.send(msg); }
}

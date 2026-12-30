import * as rules from './game';
import type { Game, PublicView } from './game';
import { SongNotFound, type MusicProvider } from './music';
import { HostNet, type ToHost } from './net';
import { songs } from './songs';

const SAVE_KEY = 'popster.host';

interface Saved {
  code: string;
  game: Game;
  /** Secret token to public player id. Tokens are how players rejoin. */
  ids: Record<string, string>;
  hostId: string | null;
  demo: boolean;
}

export const savedRoom = (): Saved | null => JSON.parse(sessionStorage.getItem(SAVE_KEY) ?? 'null');
export const forgetRoom = (): void => sessionStorage.removeItem(SAVE_KEY);

export function newRoom(code: string, target: number, hostName: string, demo: boolean): Saved {
  const game = rules.createGame(target);
  if (hostName) game.players.push({ id: 'p1', name: hostName, score: 0, online: true });
  return { code, game, ids: {}, hostId: hostName ? 'p1' : null, demo };
}

/** Runs the game on the master device: owns the state, the music and the links. */
export class Host {
  netStatus = 'Opening the room…';
  audioError = '';
  private net: HostNet;
  private playRun = 0;

  constructor(readonly room: Saved, private music: MusicProvider, private onChange: () => void) {
    // After a reload nobody is connected yet, and the song has to be restarted.
    room.game.players.forEach((p) => (p.online = p.id === room.hostId));
    if (room.game.phase === 'guess') room.game.ready = false;
    this.net = new HostNet(room.code, {
      message: (token, msg) => this.receive(token, msg),
      online: (token, online) => {
        const player = this.playerFor(token);
        if (player) { player.online = online; this.changed(); }
      },
      status: (s) => { this.netStatus = s; this.onChange(); },
    });
    this.changed();
    if (room.game.phase === 'guess') void this.playCurrent();
  }

  get view(): PublicView { return rules.publicView(this.room.game); }

  private playerFor(token: string) {
    return this.room.game.players.find((p) => p.id === this.room.ids[token]);
  }

  private receive(token: string, msg: ToHost) {
    const { game, ids } = this.room;
    const player = this.playerFor(token);
    if (msg.t === 'hello') {
      if (player) player.online = true;
      else {
        ids[token] = `p${game.players.length + 1}`;
        const name = String(msg.name).trim().slice(0, 20) || `Player ${game.players.length + 1}`;
        game.players.push({ id: ids[token], name, score: 0, online: true });
      }
      this.changed();
    } else if (player && msg.t === 'place') this.place(player.id, msg.round, msg.index);
    else if (player && msg.t === 'next' && this.view.turnId === player.id) this.next(msg.round);
  }

  start() {
    this.music.unlock();
    if (rules.start(this.room.game, songs)) this.newSong();
  }

  place(playerId: string, round: number, index: number) {
    if (rules.place(this.room.game, playerId, round, index)) this.changed();
  }

  next(round: number) {
    const { game } = this.room;
    if (game.phase !== 'reveal' || game.round !== round) return;
    rules.next(game);
    this.newSong();
  }

  /** For when the player whose turn it is has wandered off. */
  skipTurn() {
    this.music.unlock();
    rules.next(this.room.game);
    this.newSong();
  }

  replay() { this.music.unlock(); void this.playCurrent(); }
  togglePause() { this.music.unlock(); this.music.toggle().catch((e) => this.fail(e.message)); }
  fail(message: string) { this.audioError = message; this.onChange(); }

  private newSong() {
    this.changed();
    void this.playCurrent();
  }

  private async playCurrent() {
    const { game } = this.room;
    const run = ++this.playRun;
    this.audioError = '';
    while (game.phase === 'guess' && game.current) {
      const round = game.round;
      const stale = () => run !== this.playRun || game.round !== round || game.phase !== 'guess';
      try {
        const id = await this.music.load(game.current);
        if (stale()) return;
        await this.music.play(id);
        if (stale()) return;
        game.ready = true;
        this.audioError = '';
        break;
      } catch (e) {
        if (stale()) return;
        if (!(e instanceof SongNotFound)) { this.fail((e as Error).message); return; }
        console.warn('Not found on Spotify, drawing another song:', e.message);
        rules.draw(game);
      }
    }
    this.changed();
  }

  private changed() {
    sessionStorage.setItem(SAVE_KEY, JSON.stringify(this.room));
    for (const [token, you] of Object.entries(this.room.ids))
      this.net.send(token, { t: 'state', you, view: this.view });
    this.onChange();
  }
}

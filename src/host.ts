import * as rules from './game';
import type { Game, Options, PublicView, Song } from './game';
import { SongNotFound, type MusicProvider } from './music';
import { HostNet, type ToHost } from './net';
import { packs, songsIn } from './songs';

const PLAYED_KEY = 'popster.played';
const OPTIONS_KEY = 'popster.options';
const SAVE_KEY = 'popster.host.5';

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

/** Songs heard on this device, latest last. Kept between sessions. */
const playedSongs = (): string[] => JSON.parse(localStorage.getItem(PLAYED_KEY) ?? '[]');
function remember(song: Song) {
  const key = rules.songKey(song);
  const played = [...playedSongs().filter((k) => k !== key), key];
  localStorage.setItem(PLAYED_KEY, JSON.stringify(played.slice(-2000)));
}

export function newRoom(code: string, hostName: string, demo: boolean): Saved {
  const last: Partial<Options> = JSON.parse(localStorage.getItem(OPTIONS_KEY) ?? '{}');
  const known = packs.map((p) => p.id).filter((id) => last.packs?.includes(id));
  const game = rules.createGame({ ...last, packs: known.length ? known : [packs[0].id] });
  if (hostName) game.players.push({ id: 'p1', name: hostName, score: 0, online: true });
  return { code, game, ids: {}, hostId: hostName ? 'p1' : null, demo };
}

/** Runs the game on the master device: owns the state, the music and the links. */
export class Host {
  netStatus = 'Opening the room…';
  audioError = '';
  private net: HostNet;
  private playRun = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  paused = false;
  private micOn = false;
  private micTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(readonly room: Saved, private music: MusicProvider, private onChange: () => void) {
    // After a reload nobody is connected yet, and the song has to be restarted.
    room.game.players.forEach((p) => (p.online = p.id === room.hostId));
    room.game.ready = false;
    room.game.deadline = null;
    this.net = new HostNet(room.code, {
      message: (token, msg) => this.receive(token, msg),
      online: (token, online) => {
        const player = this.playerFor(token);
        if (player) { player.online = online; rules.settle(room.game); this.changed(); }
      },
      status: (s) => { this.netStatus = s; this.onChange(); },
    });
    this.changed();
    void this.playCurrent();
  }

  get view(): PublicView { return rules.publicView(this.room.game, Date.now()); }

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
    } else if (player) this.act(player.id, msg);
  }

  /** Anything a player does, whether on this device or another. */
  act(playerId: string, msg: ToHost) {
    const { game } = this.room;
    if (msg.t === 'place') { if (rules.place(game, playerId, msg.round, msg.index)) this.changed(); }
    else if (msg.t === 'year') { if (rules.answerYear(game, playerId, msg.round, msg.year)) this.changed(); }
    else if (msg.t === 'name') { rules.name(game, playerId, msg.round, msg.title, msg.artist); this.save(); }
    else if (msg.t === 'mic') { if (this.view.turnId === playerId) this.mic(msg.on === true); }
    else if (msg.t === 'next') {
      if (this.view.turnId === playerId || game.tied?.includes(playerId)) this.next(msg.round);
    } else if (this.view.turnId === playerId) this.referee(msg);
  }

  /** Showing the answer and scoring it: for the player on turn, or the host. */
  referee(msg: ToHost) {
    const { game } = this.room;
    if (msg.t === 'reveal') { if (rules.reveal(game, msg.round)) this.changed(); }
    else if (msg.t === 'judge' && (msg.what === 'title' || msg.what === 'artist')) {
      if (rules.judge(game, msg.round, msg.what, msg.correct === true)) this.changed();
    }
  }

  start() {
    this.music.unlock();
    const { game } = this.room;
    if (!rules.start(game, songsIn(game.packs), playedSongs())) return;
    remember(game.timeline[0]);
    this.newSong();
  }

  /** Between games the host decides what and how to play. */
  setOptions(change: Partial<Options>) {
    const { game } = this.room;
    if (game.phase !== 'lobby' && game.phase !== 'over') return;
    Object.assign(game, change);
    const { target, packs, allIn, seconds, checkNames } = game;
    localStorage.setItem(OPTIONS_KEY, JSON.stringify({ target, packs, allIn, seconds, checkNames }));
    this.changed();
  }

  /** At least one pack stays on. */
  togglePack(id: string) {
    const now = this.room.game.packs;
    const chosen = packs.map((p) => p.id).filter((p) => (p === id ? !now.includes(p) : now.includes(p)));
    if (chosen.length) this.setOptions({ packs: chosen });
  }

  next(round: number) {
    const { game } = this.room;
    if (game.phase !== 'reveal' || game.round !== round) return;
    if (rules.next(game)) this.newSong();
  }

  /** For when the player whose turn it is has wandered off. */
  skipTurn() {
    this.music.unlock();
    if (rules.next(this.room.game)) this.newSong();
  }

  replay() { this.music.unlock(); void this.playCurrent(); }
  togglePause() {
    this.music.unlock();
    this.paused = !this.paused;
    this.applyPause();
    this.onChange();
  }

  /** The music goes quiet while someone speaks, or the phone would hear the song. */
  private mic(on: boolean) {
    clearTimeout(this.micTimer);
    if (on === this.micOn) return;
    this.micOn = on;
    if (on) this.micTimer = setTimeout(() => this.mic(false), 12_000);
    this.applyPause();
  }

  private applyPause() {
    this.music.setPaused(this.paused || this.micOn).catch((e) => this.fail(e.message));
  }

  fail(message: string) { this.audioError = message; this.onChange(); }

  private newSong() {
    this.changed();
    void this.playCurrent();
  }

  private async playCurrent() {
    const { game } = this.room;
    const run = ++this.playRun;
    this.audioError = '';
    while (game.current) {
      const round = game.round;
      const stale = () => run !== this.playRun || game.round !== round || !game.current;
      try {
        const id = await this.music.load(game.current);
        if (stale()) return;
        await this.music.play(id);
        if (stale()) return;
        rules.setReady(game, Date.now());
        remember(game.current);
        this.paused = this.micOn = false;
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

  private save() { sessionStorage.setItem(SAVE_KEY, JSON.stringify(this.room)); }

  private changed() {
    const { game } = this.room;
    clearTimeout(this.timer);
    if (game.deadline !== null) this.timer = setTimeout(() => {
      rules.expire(game, Date.now());
      this.changed();
    }, Math.max(0, game.deadline - Date.now()) + 5);
    if (!game.current) this.mic(false);
    this.save();
    for (const [token, you] of Object.entries(this.room.ids))
      this.net.send(token, { t: 'state', you, view: this.view });
    this.onChange();
  }
}

// Pure game rules. Only the host runs these; guests just see a PublicView.

export interface Song { title: string; artist: string; year: number }
export interface Player { id: string; name: string; score: number; online: boolean }
export interface Result { song: Song; correct: boolean; playerId: string }
export type Phase = 'lobby' | 'guess' | 'reveal' | 'over';

export interface Game {
  phase: Phase;
  players: Player[];
  timeline: Song[];
  deck: Song[];
  current: Song | null;
  /** True once the current song is audible. Placing is blocked until then. */
  ready: boolean;
  turn: number;
  /** Changes with every drawn song, so late messages can't hit the wrong one. */
  round: number;
  target: number;
  result: Result | null;
}

/** What guests receive. Never contains the current song or the deck. */
export interface PublicView {
  phase: Phase;
  players: Player[];
  timeline: Song[];
  ready: boolean;
  turnId: string | null;
  round: number;
  target: number;
  result: Result | null;
}

export const createGame = (target: number): Game => ({
  phase: 'lobby', players: [], timeline: [], deck: [], current: null,
  ready: false, turn: 0, round: 0, target, result: null,
});

export function shuffle<T>(items: readonly T[], random = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/** Starts (or restarts) the game. The first card is dealt face up. */
export function start(g: Game, songs: readonly Song[]): boolean {
  if (g.phase === 'guess' || g.phase === 'reveal' || g.players.length < 2) return false;
  g.players.forEach((p) => (p.score = 0));
  g.deck = shuffle(songs);
  g.timeline = [g.deck.pop()!];
  g.turn = 0;
  g.result = null;
  draw(g);
  return true;
}

/** Draws a new song for whoever's turn it is. Ends the game on an empty deck. */
export function draw(g: Game): void {
  g.current = g.deck.pop() ?? null;
  g.ready = false;
  g.round++;
  g.phase = g.current ? 'guess' : 'over';
}

/** `index` is the gap: 0 is before the first card, timeline.length after the last. */
export function fits(timeline: readonly Song[], year: number, index: number): boolean {
  const before = timeline[index - 1]?.year ?? -Infinity;
  const after = timeline[index]?.year ?? Infinity;
  return before <= year && year <= after;
}

export function place(g: Game, playerId: string, round: number, index: number): boolean {
  const player = g.players[g.turn];
  if (g.phase !== 'guess' || !g.ready || !g.current || g.round !== round) return false;
  if (player?.id !== playerId) return false;
  if (!Number.isInteger(index) || index < 0 || index > g.timeline.length) return false;

  const correct = fits(g.timeline, g.current.year, index);
  if (correct) {
    player.score++;
    g.timeline.splice(index, 0, g.current);
  }
  g.result = { song: g.current, correct, playerId };
  g.current = null;
  g.phase = player.score >= g.target ? 'over' : 'reveal';
  return true;
}

/** Moves on to the next player who is online. */
export function next(g: Game): void {
  if (g.phase !== 'reveal' && g.phase !== 'guess') return;
  const n = g.players.length;
  let turn = (g.turn + 1) % n;
  for (let i = 0; i < n && !g.players[turn].online; i++) turn = (turn + 1) % n;
  g.turn = turn;
  g.result = null;
  draw(g);
}

export const publicView = (g: Game): PublicView => ({
  phase: g.phase, players: g.players, timeline: g.timeline, ready: g.ready,
  turnId: g.phase === 'lobby' ? null : (g.players[g.turn]?.id ?? null),
  round: g.round, target: g.target, result: g.result,
});

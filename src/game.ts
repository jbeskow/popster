// Pure game rules. Only the host runs these; guests just see a PublicView.
import { matches } from './match';

export interface Song {
  title: string;
  artist: string;
  year: number;
  /** Other artist names that count as right, such as a featured singer. */
  also?: string[];
  /** For speech recognition, when it isn't English. */
  lang?: string;
}
export interface Player { id: string; name: string; score: number; online: boolean }
/** `guess` is null when it was said out loud, `correct` is null until someone has scored it. */
export interface Named { guess: string | null; correct: boolean | null }
export interface Result {
  song: Song;
  placements: { playerId: string; index: number; correct: boolean }[];
  /** Did the player whose turn it was name the song? Null in a tie-break. */
  title: Named | null;
  artist: Named | null;
  /** Tie-break answers, best first. */
  years: { playerId: string; year: number }[];
}
export type Phase = 'lobby' | 'guess' | 'name' | 'tiebreak' | 'reveal' | 'over';

/** What the host chooses before a game. */
export interface Options {
  /** Points to win. Not used when playing alone. */
  target: number;
  /** Ids of the song packs to play with. */
  packs: string[];
  /** A timer on each turn. When it runs out, everyone may take a spot. */
  allIn: boolean;
  seconds: number;
  /** Title and artist are typed or spoken and checked here, not said out loud and scored by hand. */
  checkNames: boolean;
}

/** Playing alone, this many misplaced songs end the game. */
export const LIVES = 3;

export interface Game extends Options {
  phase: Phase;
  players: Player[];
  timeline: Song[];
  deck: Song[];
  current: Song | null;
  /** True once the current song is audible. Nobody can answer until then. */
  ready: boolean;
  turn: number;
  /** Changes with every drawn song, so late messages can't hit the wrong one. */
  round: number;
  /** One player when the game started. Anyone who joins later waits for the next game. */
  solo: boolean;
  misses: number;
  /** All-in: anyone may take a spot. */
  open: boolean;
  /** When the timer runs out, in the host's clock. */
  deadline: number | null;
  /** Player id to the gap they took, in the order they took them. */
  claims: Record<string, number>;
  names: { title: string; artist: string };
  /** Players who share the lead after the last round, and settle it by year. */
  tied: string[] | null;
  answers: Record<string, number>;
  winners: string[];
  result: Result | null;
}

/** What guests receive. Never contains the current song, the deck or tie-break answers. */
export interface PublicView extends Options {
  phase: Phase;
  players: Player[];
  timeline: Song[];
  ready: boolean;
  turnId: string | null;
  round: number;
  solo: boolean;
  misses: number;
  /** Language to listen for, only while the song is being named. */
  lang: string | null;
  open: boolean;
  /** Milliseconds left. Relative, because clocks differ between devices. */
  remaining: number | null;
  claims: Record<string, number>;
  tied: string[] | null;
  answered: string[];
  winners: string[];
  lastRound: boolean;
  /** What follows the reveal, or null while title and artist still need scoring. */
  upNext: 'song' | 'tiebreak' | 'result' | null;
  result: Result | null;
}

export const defaults: Options = { target: 5, packs: [], allIn: false, seconds: 20, checkNames: false };

export const createGame = (options: Partial<Options> = {}): Game => ({
  ...defaults, ...options, solo: false, misses: 0,
  phase: 'lobby', players: [], timeline: [], deck: [], current: null, ready: false,
  turn: 0, round: 0, open: false, deadline: null, claims: {},
  names: { title: '', artist: '' }, tied: null, answers: {}, winners: [], result: null,
});

export function shuffle<T>(items: readonly T[], random = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export const songKey = (s: Song): string => `${s.artist}|${s.title}`.toLowerCase();

/**
 * A shuffled deck, drawn from the end. Songs nobody has heard come first, then
 * older ones, and last the most recent half, so a repeat is as far off as possible.
 * `played` holds song keys, latest last.
 */
export function buildDeck(songs: readonly Song[], played: readonly string[] = []): Song[] {
  const when = new Map(played.map((key, i) => [key, i]));
  const at = (s: Song) => when.get(songKey(s)) ?? -1;
  const heard = songs.filter((s) => at(s) >= 0).sort((a, b) => at(b) - at(a));
  const recent = heard.splice(0, Math.floor(songs.length / 2));
  return [...recent, ...shuffle(heard), ...shuffle(songs.filter((s) => at(s) < 0))];
}

/** Starts (or restarts) the game. The first card is dealt face up. */
export function start(g: Game, songs: readonly Song[], played: readonly string[] = []): boolean {
  if ((g.phase !== 'lobby' && g.phase !== 'over') || g.players.length < 1 || songs.length < 2) return false;
  g.players.forEach((p) => (p.score = 0));
  g.deck = buildDeck(songs, played);
  g.timeline = [g.deck.pop()!];
  g.turn = 0;
  g.tied = null;
  g.winners = [];
  g.solo = g.players.length === 1;
  g.misses = 0;
  draw(g);
  return true;
}

/** Draws a new song for the current turn or tie-break. An empty deck ends the game. */
export function draw(g: Game): void {
  g.current = g.deck.pop() ?? null;
  g.ready = false;
  g.open = false;
  g.deadline = null;
  g.claims = {};
  g.names = { title: '', artist: '' };
  g.answers = {};
  g.result = null;
  g.round++;
  if (g.current) g.phase = g.tied ? 'tiebreak' : 'guess';
  else finish(g, g.solo ? [g.players[g.turn].id] : (g.tied ?? leaders(g)));
}

/** The song is audible: answers count from now, and the clock starts. */
export function setReady(g: Game, now: number): void {
  g.ready = true;
  g.deadline = g.phase === 'guess' && g.allIn ? now + g.seconds * 1000 : null;
}

/** The timer ran out: first the turn opens to all, then it is time to name the song. */
export function expire(g: Game, now: number): void {
  if (g.phase !== 'guess' || g.deadline === null || now < g.deadline) return;
  if (g.open || g.solo) { startNaming(g); return; }
  g.open = true;
  g.deadline = now + g.seconds * 1000;
}

/** `index` is the gap: 0 is before the first card, timeline.length after the last. */
export function fits(timeline: readonly Song[], year: number, index: number): boolean {
  const before = timeline[index - 1]?.year ?? -Infinity;
  const after = timeline[index]?.year ?? Infinity;
  return before <= year && year <= after;
}

/** Takes a gap. Normally that ends the guessing; in all-in, each gap goes to one player. */
export function place(g: Game, playerId: string, round: number, index: number): boolean {
  if (g.phase !== 'guess' || !g.ready || g.round !== round) return false;
  if (!Number.isInteger(index) || index < 0 || index > g.timeline.length) return false;
  if (!g.players.some((p) => p.id === playerId)) return false;
  if (!g.open && g.players[g.turn].id !== playerId) return false;
  if (playerId in g.claims || Object.values(g.claims).includes(index)) return false;
  g.claims[playerId] = index;
  if (!g.open) startNaming(g);
  else settle(g);
  return true;
}

function startNaming(g: Game): void {
  g.phase = 'name';
  g.deadline = null;
}

/** Title and artist, sent as the player types. Checked when the song is revealed. */
export function name(g: Game, playerId: string, round: number, title: string, artist: string): void {
  if (g.phase !== 'name' || !g.checkNames || g.round !== round || g.players[g.turn].id !== playerId) return;
  g.names = { title: String(title).trim().slice(0, 100), artist: String(artist).trim().slice(0, 100) };
}

/** A tie-break answer. */
export function answerYear(g: Game, playerId: string, round: number, year: number): boolean {
  if (g.phase !== 'tiebreak' || !g.ready || g.round !== round || !g.tied?.includes(playerId)) return false;
  if (!Number.isInteger(year) || year < 1000 || year > 9999 || playerId in g.answers) return false;
  g.answers[playerId] = year;
  settle(g);
  return true;
}

/** Moves on if there is nobody left to wait for. */
export function settle(g: Game): void {
  const waiting = (ids: string[], done: object) =>
    ids.some((id) => !(id in done) && g.players.find((p) => p.id === id)?.online);
  if (g.phase === 'guess' && g.open) {
    const full = Object.keys(g.claims).length > g.timeline.length;
    if (full || !waiting(g.players.map((p) => p.id), g.claims)) startNaming(g);
  } else if (g.phase === 'tiebreak' && Object.keys(g.answers).length > 0 && !waiting(g.tied!, g.answers)) {
    revealTiebreak(g);
  }
}

/** The song has been named, or not: show the answer. */
export function reveal(g: Game, round: number): boolean {
  if (g.phase !== 'name' || g.round !== round) return false;
  const song = g.current!;
  const placements = Object.entries(g.claims).map(([playerId, index]) =>
    ({ playerId, index, correct: fits(g.timeline, song.year, index) }));
  const check = (guess: string, answers: string[]): Named =>
    g.checkNames ? { guess, correct: matches(guess, answers) } : { guess: null, correct: null };
  const title = check(g.names.title, [song.title]);
  const artist = check(g.names.artist, [song.artist, ...(song.also ?? [])]);

  for (const p of g.players) if (placements.some((c) => c.correct && c.playerId === p.id)) p.score++;
  if (title.correct) g.players[g.turn].score += 0.5;
  if (artist.correct) g.players[g.turn].score += 0.5;
  const right = placements.find((c) => c.correct);
  if (right) g.timeline.splice(right.index, 0, song);
  else g.misses++;

  g.result = { song, placements, title, artist, years: [] };
  g.current = null;
  g.deadline = null;
  g.phase = 'reveal';
  return true;
}

/** Scores the title or artist. Can be changed until the next song. */
export function judge(g: Game, round: number, what: 'title' | 'artist', correct: boolean): boolean {
  const named = g.phase === 'reveal' && g.round === round ? g.result?.[what] : null;
  if (!named || named.correct === correct) return false;
  g.players[g.turn].score += (correct ? 0.5 : 0) - (named.correct ? 0.5 : 0);
  named.correct = correct;
  return true;
}
const judged = (g: Game) => g.result?.title?.correct !== null && g.result?.artist?.correct !== null;

function revealTiebreak(g: Game): void {
  const song = g.current!;
  const off = (year: number) => Math.abs(year - song.year);
  const years = Object.entries(g.answers).map(([playerId, year]) => ({ playerId, year }))
    .sort((a, b) => off(a.year) - off(b.year));
  g.result = { song, placements: [], title: null, artist: null, years };
  g.current = null;
  const best = years.filter((y) => off(y.year) === off(years[0].year)).map((y) => y.playerId);
  if (best.length === 1) finish(g, best);
  else { g.tied = best; g.phase = 'reveal'; }
}

const leaders = (g: Game): string[] => {
  const best = Math.max(...g.players.map((p) => p.score));
  return g.players.filter((p) => p.score === best).map((p) => p.id);
};
const reachedTarget = (g: Game) => g.players.some((p) => p.score >= g.target);

function finish(g: Game, winners: string[]): void {
  g.winners = winners;
  g.phase = 'over';
}

/** The next player who is online. Not after the current one means a new round. */
function nextTurn(g: Game): number {
  if (g.solo) return g.turn;
  const n = g.players.length;
  let turn = (g.turn + 1) % n;
  for (let i = 0; i < n && !g.players[turn].online; i++) turn = (turn + 1) % n;
  return turn;
}

/** Alone, the game ends on the last miss. Otherwise: who leads once everyone has had their turn and someone has enough points. */
function roundLeaders(g: Game): string[] | null {
  if (g.solo) return g.misses >= LIVES ? [g.players[g.turn].id] : null;
  return !g.tied && nextTurn(g) <= g.turn && reachedTarget(g) ? leaders(g) : null;
}

/** Moves on: next turn, tie-break or result. During a turn this skips it. */
export function next(g: Game): boolean {
  if (g.phase === 'tiebreak') {
    // Skipped, so only those who did answer are in the running.
    if (Object.keys(g.answers).length > 0) { revealTiebreak(g); return true; }
  } else if (g.phase !== 'guess' && !(g.phase === 'reveal' && judged(g))) return false;
  const best = roundLeaders(g);
  if (best?.length === 1) {
    g.current = null;
    g.deadline = null;
    finish(g, best);
    return true;
  }
  if (best) g.tied = best;
  else if (!g.tied) g.turn = nextTurn(g);
  draw(g);
  return true;
}

function upNext(g: Game): PublicView['upNext'] {
  if (g.phase !== 'reveal' || !judged(g)) return null;
  if (g.tied) return 'tiebreak';
  const best = roundLeaders(g);
  return !best ? 'song' : best.length > 1 ? 'tiebreak' : 'result';
}

export const publicView = (g: Game, now: number): PublicView => ({
  phase: g.phase, players: g.players, timeline: g.timeline, ready: g.ready,
  turnId: g.phase === 'lobby' ? null : (g.players[g.turn]?.id ?? null),
  round: g.round, target: g.target, packs: g.packs, solo: g.solo, misses: g.misses,
  lang: g.phase === 'name' ? (g.current?.lang ?? null) : null, allIn: g.allIn, seconds: g.seconds, checkNames: g.checkNames, open: g.open,
  remaining: g.deadline === null ? null : Math.max(0, g.deadline - now),
  claims: g.claims, tied: g.tied, answered: Object.keys(g.answers), winners: g.winners,
  lastRound: !g.solo && g.phase !== 'over' && !roundLeaders(g) && !g.tied && reachedTarget(g),
  upNext: upNext(g), result: g.result,
});

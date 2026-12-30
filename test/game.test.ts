import { expect, test } from 'vitest';
import * as g from '../src/game';
import { matches } from '../src/match';
import { songs } from '../src/songs';
import { pickTrack } from '../src/spotify';

const song = (year: number) => ({ title: `Song ${year}`, artist: 'Someone', year });
/** Three players, 1970 and 1990 on the table, 1980 playing. Gap 1 is right. */
function game(target = 5, allIn = 0) {
  const s = g.createGame(target, allIn);
  s.players = ['a', 'b', 'c'].map((id) => ({ id, name: id, score: 0, online: true }));
  s.timeline = [song(1970), song(1990)];
  s.deck = [2020, 2015, 2010, 2005, 2000].map(song);
  s.current = song(1980);
  s.phase = 'guess';
  s.round = 1;
  g.setReady(s, 0);
  return s;
}
const scores = (s: g.Game) => s.players.map((p) => p.score);
/** Plays the current turn, rightly or wrongly. */
function turn(s: g.Game, correct: boolean) {
  g.setReady(s, 0);
  const i = [...Array(s.timeline.length + 1).keys()].find((i) => g.fits(s.timeline, s.current!.year, i) === correct)!;
  expect(g.place(s, s.players[s.turn].id, s.round, i)).toBe(true);
}

test('gaps, including ties with a neighbouring year', () => {
  const t = [song(1970), song(1990)];
  expect([0, 1, 2].map((i) => g.fits(t, 1980, i))).toEqual([false, true, false]);
  expect([0, 1, 2].map((i) => g.fits(t, 1990, i))).toEqual([false, true, true]);
});
test('a correct placement scores and joins the timeline, a wrong one does neither', () => {
  const s = game();
  turn(s, true);
  expect(scores(s)).toEqual([1, 0, 0]);
  expect(s.timeline.map((x) => x.year)).toEqual([1970, 1980, 1990]);
  const w = game();
  turn(w, false);
  expect(scores(w)).toEqual([0, 0, 0]);
  expect(w.timeline).toHaveLength(2);
});
test('rejects wrong player, stale round, bad index and early placement', () => {
  const s = game();
  expect(g.place(s, 'b', 1, 1)).toBe(false);
  expect(g.place(s, 'a', 0, 1)).toBe(false);
  expect(g.place(s, 'a', 1, 3)).toBe(false);
  expect(g.place(s, 'a', 1, 0.5)).toBe(false);
  s.ready = false;
  expect(g.place(s, 'a', 1, 1)).toBe(false);
});
test('next skips offline players', () => {
  const s = game();
  s.players[1].online = false;
  turn(s, true);
  g.next(s);
  expect(s.players[s.turn].id).toBe('c');
});

test('the round is finished before anyone wins', () => {
  const s = game(1);
  turn(s, true);
  expect(s.phase).toBe('reveal');
  expect(g.publicView(s, 0).lastRound).toBe(true);
  g.next(s); turn(s, false);
  g.next(s); turn(s, false);
  expect(s.phase).toBe('over');
  expect(s.winners).toEqual(['a']);
});
test('the round also ends if the last player is offline or skipped', () => {
  const s = game(1);
  s.players[2].online = false;
  turn(s, true); g.next(s); turn(s, false);
  expect(s.phase).toBe('over');
  const k = game(1);
  turn(k, true); g.next(k); turn(k, false); g.next(k); g.next(k);
  expect(k.phase).toBe('over');
  expect(k.winners).toEqual(['a']);
});
test('a tie is settled by year, repeatedly if needed', () => {
  const s = game(1);
  turn(s, true); g.next(s); turn(s, false); g.next(s); turn(s, true);
  expect(s.phase).toBe('reveal');
  expect(s.tied).toEqual(['a', 'c']);
  g.next(s);
  expect(s.phase).toBe('tiebreak');
  g.setReady(s, 0);
  const y = s.current!.year;
  expect(g.answerYear(s, 'b', s.round, y)).toBe(false);
  g.answerYear(s, 'a', s.round, y - 2);
  expect(JSON.stringify(g.publicView(s, 0))).not.toContain(String(y - 2));
  g.answerYear(s, 'c', s.round, y + 2);
  expect(s.phase).toBe('reveal');
  g.next(s); g.setReady(s, 0);
  g.answerYear(s, 'a', s.round, s.current!.year - 3);
  g.answerYear(s, 'c', s.round, s.current!.year + 1);
  expect(s.winners).toEqual(['c']);
  expect(s.phase).toBe('over');
});
test('no songs left: the leaders win', () => {
  const s = game();
  s.deck = [];
  turn(s, true);
  g.next(s);
  expect(s.winners).toEqual(['a']);
});

test('title and artist give half a point each, only to the player on turn', () => {
  const s = game();
  g.name(s, 'b', 1, 'Song 1980', 'Someone');
  g.name(s, 'a', 1, 'song 1980', 'Nobody');
  turn(s, false);
  expect(scores(s)).toEqual([0.5, 0, 0]);
  expect(s.result?.artist?.correct).toBe(false);
});
test('names are matched forgivingly', () => {
  const yes: [string, string][] = [
    ['satisfaction', "(I Can't Get No) Satisfaction"], ['i cant get no satisfaction', "(I Can't Get No) Satisfaction"],
    ['nothing compares to you', 'Nothing Compares 2 U'], ["you can't touch this", "U Can't Touch This"],
    ['Simon and Garfunkle', 'Simon & Garfunkel'], ['beatles', 'The Beatles'], ['beyonce', 'Beyoncé'],
    ['ac dc', 'AC/DC'], ['in sync', '*NSYNC'], ['bohemian rapsody', 'Bohemian Rhapsody'],
  ];
  for (const [guess, answer] of yes) expect(matches(guess, [answer]), guess).toBe(true);
  for (const [guess, answer] of [['', 'ABBA'], ['cher', 'Coolio'], ['...', 'Oasis'], ['crazy in love', 'Crazy']])
    expect(matches(guess, [answer]), guess).toBe(false);
});

test('all-in opens after the timer, and each spot goes to one player', () => {
  const s = game(5, 20);
  expect(g.publicView(s, 5000).remaining).toBe(15_000);
  g.expire(s, 19_000);
  expect(s.open).toBe(false);
  g.expire(s, 20_000);
  expect(s.open).toBe(true);
  expect(g.place(s, 'b', 1, 1)).toBe(true);
  expect(g.place(s, 'a', 1, 1)).toBe(false); // taken
  expect(g.place(s, 'b', 1, 2)).toBe(false); // one each
  expect(g.place(s, 'a', 1, 0)).toBe(true);
  expect(s.phase).toBe('guess');
  g.expire(s, 40_000);
  expect(s.phase).toBe('reveal');
  expect(scores(s)).toEqual([0, 1, 0]);
  expect(s.timeline).toHaveLength(3);
});
test('all-in ends early when everyone online has a spot', () => {
  const s = game(5, 20);
  g.expire(s, 20_000);
  g.place(s, 'a', 1, 0);
  g.place(s, 'b', 1, 1);
  s.players[2].online = false;
  g.settle(s);
  expect(s.phase).toBe('reveal');
});

test('the view for guests never leaks the current song', () => {
  const s = game();
  g.name(s, 'a', 1, 'my secret guess', '');
  expect(JSON.stringify(g.publicView(s, 0))).not.toMatch(/1980|secret/);
});
test('song list is well formed', () => {
  expect(songs.every((s) => s.year > 1950 && s.artist && s.title)).toBe(true);
  expect(new Set(songs.map((s) => s.artist + s.title)).size).toBe(songs.length);
  expect(songs.find((s) => s.title === 'Get Lucky')?.also).toContain('Pharrell Williams');
});
test('picks the right artist and avoids live versions', () => {
  const t = (name: string, artist: string, uri: string) => ({ name, uri, artists: [{ name: artist }] });
  const s = { title: 'Halo', artist: 'Beyoncé', year: 2008 };
  expect(pickTrack(s, [t('Halo', 'Cover Band', '1'), t('Halo - Live', 'Beyoncé', '2'), t('Halo', 'Beyonce', '3')])).toBe('3');
  expect(pickTrack(s, [t('Halo', 'Cover Band', '1')])).toBe(null);
});

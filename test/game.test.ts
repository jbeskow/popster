import { expect, test } from 'vitest';
import * as g from '../src/game';
import { matches } from '../src/match';
import { packs, songsIn } from '../src/songs';
import { pickTrack } from '../src/spotify';

const song = (year: number) => ({ title: `Song ${year}`, artist: 'Someone', year });
/** Three players, 1970 and 1990 on the table, 1980 playing. Gap 1 is right. */
function game(target = 5, allIn = 0, checkNames = false) {
  const s = g.createGame({ target, allIn: allIn > 0, seconds: allIn, checkNames });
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
/** Plays the current turn up to the point where the next song can start. */
function turn(s: g.Game, correct: boolean, title = false, artist = false) {
  g.setReady(s, 0);
  const i = [...Array(s.timeline.length + 1).keys()].find((i) => g.fits(s.timeline, s.current!.year, i) === correct)!;
  expect(g.place(s, s.players[s.turn].id, s.round, i)).toBe(true);
  expect(g.reveal(s, s.round)).toBe(true);
  g.judge(s, s.round, 'title', title);
  g.judge(s, s.round, 'artist', artist);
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
  expect(g.publicView(s, 0).upNext).toBe('song');
  expect(g.publicView(s, 0).lastRound).toBe(true);
  g.next(s); turn(s, false);
  g.next(s); turn(s, false);
  expect(g.publicView(s, 0).upNext).toBe('result');
  g.next(s);
  expect(s.phase).toBe('over');
  expect(s.winners).toEqual(['a']);
});
test('the round also ends if the last player is offline or skipped', () => {
  const s = game(1);
  s.players[2].online = false;
  turn(s, true); g.next(s); turn(s, false); g.next(s);
  expect(s.phase).toBe('over');
  const k = game(1);
  turn(k, true); g.next(k); turn(k, false); g.next(k); g.next(k);
  expect(k.phase).toBe('over');
  expect(k.winners).toEqual(['a']);
});
test('a tie is settled by year, repeatedly if needed', () => {
  const s = game(1);
  turn(s, true); g.next(s); turn(s, false); g.next(s); turn(s, true);
  expect(g.publicView(s, 0).upNext).toBe('tiebreak');
  g.next(s);
  expect(s.tied).toEqual(['a', 'c']);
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

test('naming comes after placing, and must be scored before the next song', () => {
  const s = game();
  g.place(s, 'a', 1, 0);
  expect(s.phase).toBe('name');
  expect(s.result).toBe(null);
  expect(g.next(s)).toBe(false);
  g.reveal(s, 1);
  expect(g.next(s)).toBe(false);
  g.judge(s, 1, 'title', true);
  expect(g.next(s)).toBe(false);
  g.judge(s, 1, 'artist', true);
  expect(scores(s)).toEqual([1, 0, 0]);
  g.judge(s, 1, 'artist', false); // changed their mind
  g.judge(s, 1, 'artist', false);
  expect(scores(s)).toEqual([0.5, 0, 0]);
  expect(g.next(s)).toBe(true);
  expect(g.judge(s, 1, 'title', false)).toBe(false);
});
test('half points can win the game', () => {
  const s = game(2);
  s.players = s.players.slice(0, 2);
  turn(s, true, true, true); g.next(s); turn(s, true); g.next(s);
  expect(s.winners).toEqual(['a']);
});
test('with name checking, scores are filled in but can be corrected', () => {
  const s = game(5, 0, true);
  g.name(s, 'a', 1, 'Song 1980', 'Someone');
  expect(s.names.title).toBe(''); // too early
  g.place(s, 'a', 1, 0);
  g.name(s, 'b', 1, 'x', 'x'); // not their turn
  g.name(s, 'a', 1, 'song 1980', 'Nobody');
  g.reveal(s, 1);
  expect(scores(s)).toEqual([0.5, 0, 0]);
  expect(s.result?.artist).toEqual({ guess: 'Nobody', correct: false });
  g.judge(s, 1, 'artist', true);
  expect(scores(s)).toEqual([1, 0, 0]);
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
  expect(s.phase).toBe('name');
  g.reveal(s, 1);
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
  expect(s.phase).toBe('name');
});

test('solo ends on the third misplaced song, whatever the score', () => {
  const s = g.createGame({ target: 1 });
  s.players = [{ id: 'a', name: 'a', score: 0, online: true }];
  expect(g.start(s, [1951, 1960, 1970, 1980, 1990, 2000, 2010].map(song))).toBe(true);
  expect(s.solo).toBe(true);
  // Whoever joins now waits for the next game.
  s.players.push({ id: 'b', name: 'b', score: 0, online: true });
  turn(s, true); g.next(s);
  expect(g.publicView(s, 0).lastRound).toBe(false);
  turn(s, false); g.next(s); turn(s, false);
  expect(g.publicView(s, 0).upNext).toBe('song');
  g.next(s);
  expect(s.players[s.turn].id).toBe('a');
  turn(s, false);
  expect(g.publicView(s, 0).upNext).toBe('result');
  g.next(s);
  expect(s.phase).toBe('over');
  expect(s.winners).toEqual(['a']);
  g.start(s, [1951, 1960, 1970].map(song));
  expect([s.solo, s.misses]).toEqual([false, 0]);
});
test('solo with a time limit: too slow is a miss, not all-in', () => {
  const s = g.createGame({ allIn: true, seconds: 10 });
  s.players = [{ id: 'a', name: 'a', score: 0, online: true }];
  g.start(s, [1951, 1960, 1970].map(song));
  g.setReady(s, 0);
  g.expire(s, 10_000);
  expect([s.phase, s.open]).toEqual(['name', false]);
  g.reveal(s, s.round);
  expect(s.misses).toBe(1);
});

test('songs heard recently come last', () => {
  const songs = Array.from({ length: 10 }, (_, i) => song(2000 + i));
  const key = (i: number) => g.songKey(songs[i]);
  const drawn = (played: string[]) => g.buildDeck(songs, played).reverse().map((s) => s.year - 2000);
  // Three heard: all others first, then the one heard longest ago.
  expect(drawn([key(4), key(7), key(1)]).slice(-3)).toEqual([4, 7, 1]);
  // All heard: the older half is shuffled, the recent half waits, oldest first.
  const all = drawn(songs.map((_, i) => key(i)));
  expect(all.slice(0, 5).sort()).toEqual([0, 1, 2, 3, 4]);
  expect(all.slice(5)).toEqual([5, 6, 7, 8, 9]);
  // Songs from other packs don't matter, and nothing goes missing.
  expect(drawn(['someone|else', key(3)]).sort()).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9]);
});

test('the view for guests never leaks the current song', () => {
  const s = game(5, 0, true);
  g.place(s, 'a', 1, 1);
  g.name(s, 'a', 1, 'my secret guess', '');
  expect(s.names.title).toBe('my secret guess');
  expect(JSON.stringify(g.publicView(s, 0))).not.toMatch(/1980|secret/);
});
test('song packs are well formed', () => {
  for (const { id, songs } of packs) {
    expect(songs.length, id).toBeGreaterThanOrEqual(50);
    for (const s of songs) {
      expect(s.year > 1950 && s.year <= 2026 && !!s.artist && !!s.title, JSON.stringify(s)).toBe(true);
      expect(matches(s.title, [s.title]) && matches(s.artist, [s.artist]), s.title).toBe(true);
    }
    expect(new Set(songs.map((s) => s.artist + s.title)).size, id).toBe(songs.length);
  }
});
test('a song has the same year in every pack, and mixes have no duplicates', () => {
  const years = new Map<string, number>();
  for (const s of packs.flatMap((p) => p.songs)) {
    const key = `${s.artist}|${s.title}`.toLowerCase();
    expect(years.get(key) ?? s.year, key).toBe(s.year);
    years.set(key, s.year);
  }
  expect(songsIn(packs.map((p) => p.id))).toHaveLength(years.size);
  expect(songsIn(['svenska']).every((s) => s.lang === 'sv-SE')).toBe(true);
});
test('picks the right artist and avoids live versions', () => {
  const t = (name: string, artist: string, uri: string) => ({ name, uri, artists: [{ name: artist }] });
  const s = { title: 'Halo', artist: 'Beyoncé', year: 2008 };
  expect(pickTrack(s, [t('Halo', 'Cover Band', '1'), t('Halo - Live', 'Beyoncé', '2'), t('Halo', 'Beyonce', '3')])).toBe('3');
  expect(pickTrack(s, [t('Halo', 'Cover Band', '1')])).toBe(null);
  const live = { title: 'Live Tomorrow', artist: 'Laleh', year: 2005 };
  expect(pickTrack(live, [t('Live Tomorrow - Live', 'Laleh', '1'), t('Live Tomorrow', 'Laleh', '2')])).toBe('2');
  const marea = { title: "Marea (We've Lost Dancing)", artist: 'Fred again..', year: 2021 };
  expect(pickTrack(marea, [t('Marea (we’ve lost dancing)', 'Fred again..', '1')])).toBe('1');
});

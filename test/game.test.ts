import { expect, test } from 'vitest';
import * as g from '../src/game';
import { songs } from '../src/songs';
import { pickTrack } from '../src/spotify';

const song = (year: number) => ({ title: `S${year}`, artist: 'A', year });
function game(target = 5) {
  const s = g.createGame(target);
  s.players = ['a', 'b', 'c'].map((id) => ({ id, name: id, score: 0, online: true }));
  s.timeline = [song(1970), song(1990)];
  s.deck = [song(2020), song(2010), song(2000)];
  s.current = song(1980);
  s.phase = 'guess';
  s.ready = true;
  s.round = 1;
  return s;
}

test('gaps, including ties with a neighbouring year', () => {
  const t = [song(1970), song(1990)];
  expect([0, 1, 2].map((i) => g.fits(t, 1980, i))).toEqual([false, true, false]);
  expect([0, 1, 2].map((i) => g.fits(t, 1990, i))).toEqual([false, true, true]);
  expect(g.fits(t, 1950, 0)).toBe(true);
});
test('a correct placement scores and joins the timeline', () => {
  const s = game();
  expect(g.place(s, 'a', 1, 1)).toBe(true);
  expect(s.players[0].score).toBe(1);
  expect(s.timeline.map((x) => x.year)).toEqual([1970, 1980, 1990]);
  expect(s.phase).toBe('reveal');
});
test('a wrong placement changes neither', () => {
  const s = game();
  g.place(s, 'a', 1, 0);
  expect(s.players[0].score).toBe(0);
  expect(s.timeline).toHaveLength(2);
  expect(s.result?.correct).toBe(false);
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
  g.place(s, 'a', 1, 1);
  g.next(s);
  expect(s.players[s.turn].id).toBe('c');
});
test('reaching the target or emptying the deck ends the game', () => {
  const s = game(1);
  g.place(s, 'a', 1, 1);
  expect(s.phase).toBe('over');
  const e = game();
  e.deck = [];
  g.place(e, 'a', 1, 1);
  g.next(e);
  expect(e.phase).toBe('over');
});
test('the view for guests never leaks the current song', () => {
  expect(JSON.stringify(g.publicView(game()))).not.toContain('S1980');
});
test('song list is well formed', () => {
  expect(songs.every((s) => s.year > 1950 && s.artist && s.title)).toBe(true);
  expect(new Set(songs.map((s) => s.artist + s.title)).size).toBe(songs.length);
});
test('picks the right artist and avoids live versions', () => {
  const t = (name: string, artist: string, uri: string) => ({ name, uri, artists: [{ name: artist }] });
  const s = { title: 'Halo', artist: 'Beyoncé', year: 2008 };
  expect(pickTrack(s, [t('Halo', 'Cover Band', '1'), t('Halo - Live', 'Beyoncé', '2'), t('Halo', 'Beyonce', '3')])).toBe('3');
  expect(pickTrack(s, [t('Halo', 'Cover Band', '1')])).toBe(null);
});

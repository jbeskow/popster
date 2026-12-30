// Three browsers play a whole game over real WebRTC, with a local PeerJS broker
// and a fake Spotify. Needs Playwright to be available. Run: npm run e2e
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { PeerServer } from 'peer';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const shots = process.env.SHOTS;

Object.assign(process.env, { VITE_PEER_HOST: '127.0.0.1', VITE_PEER_PORT: '9123', VITE_PEER_SECURE: 'false' });
PeerServer({ port: 9123, host: '127.0.0.1', path: '/' });
const vite = await createServer({ server: { port: 5199 }, logLevel: 'error' });
await vite.listen();
const url = 'http://127.0.0.1:5199/';

const browser = await chromium.launch({ args: ['--disable-features=WebRtcHideLocalIpsWithMdns'] });
const errors = [];
const device = async (name) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(`${name}: ${e}`));
  page.on('dialog', (d) => d.accept());
  return page;
};
const shot = (page, name) => shots && page.screenshot({ path: `${shots}/${name}.png`, fullPage: true });

// ---- Fake Spotify ----
const played = [];
let searches = 0;
let notFound = 0;
const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
async function fakeSpotify(page) {
  await page.route('https://accounts.spotify.com/authorize?*', (r) => {
    const q = new URL(r.request().url()).searchParams;
    assert.equal(q.get('code_challenge_method'), 'S256');
    return r.fulfill({ status: 302, headers: { location: `${q.get('redirect_uri')}?code=abc&state=${q.get('state')}` } });
  });
  await page.route('https://accounts.spotify.com/api/token', (r) => {
    assert.ok(new URLSearchParams(r.request().postData()).get('code_verifier'));
    return r.fulfill({ headers: cors, json: { access_token: 'T', refresh_token: 'R', expires_in: 3600 } });
  });
  await page.route('https://sdk.scdn.co/spotify-player.js', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: `window.Spotify = { Player: class { l = {}; addListener(e, f) { this.l[e] = f } activateElement() {}
      n = 0; disconnect() {} async togglePlay() {}
      connect() { setTimeout(() => this.l.ready({ device_id: 'dev' + ++this.n }), 50) } } };
      window.onSpotifyWebPlaybackSDKReady();`,
  }));
  await page.route('https://api.spotify.com/**', (r) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ headers: cors });
    const u = new URL(req.url());
    if (u.pathname.endsWith('/search')) {
      // The first song is "missing", so the host has to draw another one.
      if (++searches === 1) return r.fulfill({ headers: cors, json: { tracks: { items: [] } } });
      const m = JSON.parse(currentSong);
      return r.fulfill({ headers: cors, json: { tracks: { items: [{ name: m.title, uri: `spotify:track:${searches}`, artists: [{ name: m.artist }] }] } } });
    }
    if (u.pathname.endsWith('/me/player')) return r.fulfill({ status: 404, headers: cors, json: {} });
    // Spotify never recognises the first device, so the player must register again.
    if (u.searchParams.get('device_id') === 'dev1') {
      notFound++;
      return r.fulfill({ status: 404, headers: cors, json: { error: { message: 'Device not found' } } });
    }
    played.push(req.postDataJSON().uris[0]);
    return r.fulfill({ status: 204, headers: cors });
  });
}

const host = await device('host');
let currentSong = '';
await fakeSpotify(host);
const saved = () => host.evaluate(() => JSON.parse(sessionStorage.getItem('popster.host')));
// The fake search answers with whatever the host is looking for.
await host.exposeFunction('__song', (s) => { currentSong = s; });
await host.addInitScript(() => {
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (k === 'popster.host') { const c = JSON.parse(v).game.current; if (c) window.__song(JSON.stringify(c)); }
    return set.call(this, k, v);
  };
  const parse = window.fetch;
  window.fetch = async (u, o) => { // Also covers a redraw, which is saved only afterwards.
    if (String(u).includes('/search?')) {
      const q = new URL(u).searchParams.get('q');
      const { songs } = await import('/src/songs.ts');
      const clean = (s) => s.replace(/["():*]/g, '').replace(/\s+/g, '').toLowerCase();
      const hit = songs.find((s) => clean(`track:${s.title}artist:${s.artist}`) === clean(q));
      await window.__song(JSON.stringify(hit));
    }
    return parse(u, o);
  };
});

// ---- Log in and open a room ----
await host.goto(url);
await shot(host, '1-home');
await host.click('#host');
await host.fill('#client', 'client123');
await shot(host, '2-spotify');
await host.click('#login button');
await host.fill('#name', 'Hedda');
await host.fill('#target', '3');
await host.click('#create button:not(.link)');
await host.waitForSelector('.invite');
const code = (await saved()).code;
console.log('room open', code);

const guests = [];
for (const name of ['Gustaf', '<b>Eve</b>']) {
  const p = await device(name);
  await p.goto(`${url}#join=${code}`);
  await p.fill('#name', name);
  await p.click('#enter button');
  await p.waitForSelector('.players');
  guests.push(p);
}
await host.waitForFunction(() => document.querySelectorAll('.players li').length === 3);
await shot(host, '3-lobby');
console.log('two guests joined');

const pages = { p1: host, p2: guests[0], p3: guests[1] };
const turn = async (correct) => {
  await host.waitForFunction(() => JSON.parse(sessionStorage.getItem('popster.host')).game.ready);
  const { game } = await saved();
  const page = pages[game.players[game.turn].id];
  const after = game.timeline.filter((s) => s.year <= game.current.year).length;
  const wrong = [...game.timeline.keys(), game.timeline.length].find((i) =>
    (game.timeline[i - 1]?.year ?? -1) > game.current.year || (game.timeline[i]?.year ?? 9999) < game.current.year);
  await page.click(`.gap[data-index="${correct ? after : wrong}"]`);
  for (const p of Object.values(pages)) assert.ok(!(await p.content()).includes(game.current.title.replace(/&/g, '&amp;') + '<'), 'song leaked');
  return { page, game, commit: () => page.click('#place') };
};

// ---- Turns ----
await host.click('#start');
let t = await turn(true);
await shot(t.page, '4-turn');
await t.commit();
await guests[1].waitForSelector('.right');
assert.equal(await guests[1].locator('.card').count(), 2);
assert.equal(searches, 2, 'missing song was replaced');
console.log('correct placement reaches everyone; missing song replaced');

await host.click('#next');
t = await turn(false);
await t.commit();
await host.waitForSelector('.wrong');
assert.equal(await host.locator('.card').count(), 2);
await shot(guests[0], '5-missed');
console.log('wrong placement adds nothing');

// ---- A guest reloads (as when a phone drops the page) and keeps the seat ----
await guests[0].reload();
await guests[0].click('#enter button');
await guests[0].waitForSelector('.wrong');
await host.waitForFunction(() => document.querySelectorAll('.players li:not(.offline)').length === 3);
assert.equal((await saved()).game.players.length, 3);
console.log('guest rejoined as the same player');

// ---- The host reloads and everyone finds the room again ----
const before = (await saved()).game;
await host.reload();
await host.click('#resume');
await host.waitForFunction(() => document.querySelectorAll('.players li:not(.offline)').length === 3, null, { timeout: 60_000 });
assert.deepEqual((await saved()).game.timeline, before.timeline);
console.log('host resumed, guests reconnected by themselves');

// ---- Play to the end ----
while ((await saved()).game.phase !== 'over') {
  if (await host.locator('#next').count()) await host.click('#next');
  t = await turn(true);
  await t.commit();
  await host.waitForFunction(() => JSON.parse(sessionStorage.getItem('popster.host')).game.phase !== 'guess');
}
await guests[0].waitForFunction(() => /wins?!/.test(document.querySelector('.status').textContent));
await shot(guests[0], '6-over');
assert.ok(played.length > 5);
assert.equal(notFound, 6, 'recovered from a lost device, before and after the host reload');
assert.deepEqual(errors, []);
console.log('game over, no page errors');
await browser.close();
process.exit(0);

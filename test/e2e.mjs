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
  page.setDefaultTimeout(12_000);
  await page.addInitScript(() => { // Fake speech recognition that hears one phrase.
    window.SpeechRecognition = class {
      abort() {}
      start() { setTimeout(() => { this.onresult({ results: [[{ transcript: window.heard }]] }); setTimeout(() => this.onend(), 200); }, 200); }
    };
  });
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
    assert.match(q.get('client_id'), /^[0-9a-f]{32}$/, 'built-in client id');
    return r.fulfill({ status: 302, headers: { location: `${q.get('redirect_uri')}?code=abc&state=${q.get('state')}` } });
  });
  await page.route('https://accounts.spotify.com/api/token', (r) => {
    assert.ok(new URLSearchParams(r.request().postData()).get('code_verifier'));
    return r.fulfill({ headers: cors, json: { access_token: 'T', refresh_token: 'R', expires_in: 3600 } });
  });
  await page.route('https://sdk.scdn.co/spotify-player.js', (r) => r.fulfill({
    contentType: 'text/javascript',
    body: `window.Spotify = { Player: class { l = {}; addListener(e, f) { this.l[e] = f } activateElement() {}
      n = 0; disconnect() {} async pause() { window.pauses = (window.pauses ?? 0) + 1 } async resume() { window.resumes = (window.resumes ?? 0) + 1 }
      connect() { setTimeout(() => this.l.ready({ device_id: 'dev' + ++this.n }), 50) } } };
      window.onSpotifyWebPlaybackSDKReady();`,
  }));
  await page.route('https://api.spotify.com/**', (r) => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.fulfill({ headers: cors });
    const u = new URL(req.url());
    if (u.pathname === '/v1/me') return r.fulfill({ headers: cors, json: { id: 'x' } });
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
const saved = () => host.evaluate(() => JSON.parse(sessionStorage.getItem('popster.host.5')));
// The fake search answers with whatever the host is looking for.
await host.exposeFunction('__song', (s) => { currentSong = s; });
await host.addInitScript(() => {
  const set = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) {
    if (k === 'popster.host.5') { const c = JSON.parse(v).game.current; if (c) window.__song(JSON.stringify(c)); }
    return set.call(this, k, v);
  };
  const parse = window.fetch;
  window.fetch = async (u, o) => { // Also covers a redraw, which is saved only afterwards.
    if (String(u).includes('/search?')) {
      const q = new URL(u).searchParams.get('q');
      const songs = (await import('/src/songs.ts')).packs.flatMap((p) => p.songs);
      const clean = (s) => s.replace(/["():*]/g, '').replace(/\s+/g, '').toLowerCase();
      const hit = songs.find((s) => clean(`track:${s.title}artist:${s.artist}`) === clean(q));
      await window.__song(JSON.stringify(hit));
    }
    return parse(u, o);
  };
});

const openRoom = async () => {
  await host.fill('[name=name]', 'Hedda');
  await host.click('#create button:not(.link)');
  await host.waitForSelector('.invite');
  return (await saved()).code;
};
const setRules = async (target, seconds, check) => {
  await host.fill('[name=target]', String(target));
  await host.setChecked('[name=allIn]', seconds > 0);
  if (seconds) await host.fill('[name=seconds]', String(seconds));
  await host.setChecked('[name=checkNames]', check);
};
const enter = async (page, code, name) => {
  await page.goto('about:blank');
  await page.goto(`${url}#join=${code}`);
  await page.fill('[name=name]', name);
  await page.click('#enter button');
  await page.waitForSelector('.players');
};
const everyoneIn = () => host.waitForFunction(() =>
  document.querySelectorAll('.players li:not(.offline)').length === 3, null, { timeout: 60_000 });

// ---- Log in and open a room ----
await host.goto(url);
await shot(host, '1-home');
await host.click('#host');
await shot(host, '1b-login');
{
  // A host with their own Spotify app, on another device.
  const other = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await other.newPage();
  await fakeSpotify(page);
  const asked = [];
  page.on('request', (r) => { if (r.url().includes('/authorize?')) asked.push(new URL(r.url()).searchParams); });
  await page.goto(url);
  await page.click('#host');
  await page.click('#own summary');
  await page.click('#own .copy button');
  await page.waitForSelector('#own .copy button:has-text("Copied")');
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  await shot(page, '1c-own-app');
  await page.fill('[name=client]', 'not an id');
  await page.click('#own-login button');
  assert.equal(asked.length, 0, 'a malformed id is stopped');
  await page.fill('[name=client]', ` ${'a1'.repeat(16)} `);
  await page.click('#own-login button');
  await page.waitForSelector('#create');
  assert.equal(asked[0].get('client_id'), 'a1'.repeat(16));
  assert.equal(asked[0].get('redirect_uri'), copied, 'the copied address is the one we log in with');
  // The built-in login goes back to the built-in app.
  await page.evaluate(() => localStorage.removeItem('popster.spotify.token'));
  await page.reload();
  await page.click('#host');
  assert.equal(await page.inputValue('[name=client]'), 'a1'.repeat(16), 'own id is remembered');
  await page.click('#login button');
  await page.waitForSelector('#create');
  assert.notEqual(asked[1].get('client_id'), 'a1'.repeat(16));

  // Spotify lets people who aren't on the app's list log in, and then refuses everything.
  let registered = false;
  await page.route('https://api.spotify.com/v1/me', (r) => r.request().method() === 'OPTIONS' ? r.fulfill({ headers: cors })
    : registered ? r.fulfill({ headers: cors, json: { id: 'x' } })
    : r.fulfill({ status: 403, headers: cors, body: 'User not registered in the Developer Dashboard' }));
  // Already logged in from before: found out when opening a room.
  await page.click('#create button:not(.link)');
  await page.waitForSelector('.error:has-text("isn’t on the Popster owner’s list")');
  assert.ok(await page.isVisible('[name=client]'), 'the guide is open');
  await shot(page, '1e-refused');
  // Logging in again gives the same answer right away, and lets you pick another account.
  await page.click('#login button');
  await page.waitForSelector('.error:has-text("isn’t on the Popster owner’s list")');
  assert.equal(asked.at(-1).get('show_dialog'), 'true');
  registered = true;
  await page.fill('[name=client]', 'b2'.repeat(16));
  await page.click('#own-login button');
  await page.waitForSelector('#create');
  await other.close();
  console.log('own Spotify app: guide, copy, login; refused accounts are sent there');
}
await host.click('#login button');
const code = await openRoom();
const guests = [await device('Gustaf'), await device('Eve')];
await enter(guests[0], code, 'Gustaf');
await enter(guests[1], code, '<b>Eve</b>');
{
  // A guest whose network lets nothing through, and one with the wrong code.
  const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const blocked = await context.newPage();
  await blocked.addInitScript(() => {
    const Real = window.RTCPeerConnection;
    window.RTCPeerConnection = class extends Real {
      constructor(config) { super({ ...config, iceServers: [], iceTransportPolicy: 'relay' }); }
    };
  });
  const lost = await context.newPage();
  for (const [page, room] of [[blocked, code], [lost, 'QQQQQ']]) {
    await page.goto(`${url}#join=${room}`);
    await page.fill('[name=name]', 'Nils');
    await page.click('#enter button');
  }
  await Promise.all([
    blocked.waitForSelector('text=Join the same Wi-Fi as the host', { timeout: 30_000 }),
    lost.waitForSelector('text=Can’t find room QQQQQ'),
  ]);
  await shot(blocked, '1d-blocked');
  await context.close();
  console.log('blocked network and wrong code are explained');
}
await everyoneIn();
assert.equal(await host.isChecked('[name=allIn]'), false, 'all-in is opt-in');
await setRules(1, 0, true);
console.log('login, room, two guests');

const pages = { p1: host, p2: guests[0], p3: guests[1] };
const playing = async () => {
  await host.waitForFunction(() => JSON.parse(sessionStorage.getItem('popster.host.5')).game.ready);
  const { game } = await saved();
  const { timeline: t, current: { year } } = game;
  const gaps = [...t.keys(), t.length];
  const fits = (i) => (t[i - 1]?.year ?? 0) <= year && year <= (t[i]?.year ?? 9999);
  for (const p of Object.values(pages)) assert.ok(!(await p.textContent('#app')).includes(game.current.title), 'song leaked');
  return { game, page: pages[game.players[game.turn].id], right: gaps.find(fits), wrong: gaps.find((i) => !fits(i)) };
};
const phase = (want) => host.waitForFunction((w) => JSON.parse(sessionStorage.getItem('popster.host.5')).game.phase === w, want);
const pick = async (page, i) => { await page.click(`.gap[data-index="${i}"]`); await page.click('#place'); };

// ---- One round to 1 point: the first player gets there, but the round goes on ----
await host.click('#start');
let t = await playing();
assert.equal(t.page, host);
await pick(host, t.right);
await host.click('#reveal');
await phase('reveal');
await guests[1].waitForFunction(() => /Last round/.test(document.querySelector('.status').textContent));
assert.equal(searches, 2, 'missing song was replaced');
console.log('target reached, round continues');

// ---- Second player: speaks the title, corrects it by hand, names the wrong artist, misses ----
await host.click('#next');
t = await playing();
assert.equal(t.page, guests[0]);
assert.equal(await guests[0].locator('#title').count(), 0, 'placing comes first');
await pick(guests[0], t.wrong);
await guests[0].evaluate((x) => { window.heard = x; }, 'something else entirely');
await guests[0].click('.name:has(#title) .mic');
await guests[0].waitForFunction(() => document.querySelector('#title').value === 'something else entirely');
await host.waitForFunction(() => window.pauses === 1 && window.resumes === 1);
await guests[0].fill('#title', t.game.current.title.toLowerCase());
await guests[0].click('#artist');
await guests[0].keyboard.type('Nobody', { delay: 20 });
await guests[1].reload(); // Someone drops out and returns while this player is typing.
await guests[1].click('#enter button');
await guests[1].waitForSelector('.players');
await everyoneIn();
await guests[0].keyboard.type(' Special', { delay: 20 });
assert.equal(await guests[0].inputValue('#artist'), 'Nobody Special');
await shot(guests[0], '3-turn');
await guests[0].click('#reveal');
await phase('reveal');
assert.deepEqual((await saved()).game.players.map((p) => p.score), [1, 0.5, 0]);
await guests[0].waitForSelector('.scoring');
await shot(guests[0], '4-reveal');
console.log('speech with correction, half point, typing survives a rejoin');

// ---- The host reloads, then the third player equalises ----
await host.reload();
await host.click('#resume');
await everyoneIn();
await host.click('#next');
t = await playing();
assert.equal(t.page, guests[1]);
await pick(guests[1], t.right);
await guests[1].click('#reveal');
await host.waitForFunction(() => /tie-break/.test(document.querySelector('#next')?.textContent));
console.log('host resumed; tie');

// ---- Tie-break, twice ----
const tie = async (a, b) => {
  t = await playing();
  assert.equal(await guests[0].locator('#year').count(), 0, 'only tied players answer');
  await host.fill('#year', String(t.game.current.year + a));
  await host.click('#year-form button');
  await guests[1].fill('#year', String(t.game.current.year + b));
  if (!a) await shot(guests[1], '5-tiebreak');
  await guests[1].click('#year-form button');
};
await host.click('#next');
await tie(0, 0);
await phase('reveal');
await host.click('#next');
await tie(-4, 1);
await phase('over');
await guests[1].waitForFunction(() => document.querySelector('.status').textContent.includes('You win!'));
await shot(guests[0], '6-over');
console.log('tie-break settled by year');

// ---- All-in ----
await host.click('#close');
await host.click('#host');
const code2 = await openRoom();
await enter(guests[0], code2, 'Gustaf');
await enter(guests[1], code2, 'Eve');
await everyoneIn();
await setRules(5, 5, false);
await host.click('[data-pack=svenska]');
await host.click('[data-pack=synth]');
await host.click('[data-pack=blandat]');
await host.waitForSelector('[data-pack=blandat][aria-pressed=false]');
await guests[0].waitForFunction(() => /Svenska klassiker, Synth och elektroniskt/.test(document.querySelector('.status').textContent));
await new Promise((r) => setTimeout(r, 400));
await host.click('[data-pack=soul]');
await shot(host, '6a-packs');
await host.click('[data-pack=soul]');
await host.click('#start');
t = await playing();
{
  const names = await host.evaluate(async () => (await import('/src/songs.ts')).songsIn(['svenska', 'synth']).map((s) => s.title));
  assert.ok(names.includes(t.game.current.title) && t.game.deck.every((s) => names.includes(s.title)), 'only the chosen packs');
}
assert.equal(await guests[0].locator('.gap').count(), 0, 'closed before the timer');
await host.click('.gap');
await shot(host, '6b-turn');
await guests[0].waitForSelector('.gap:not(:disabled)');
await guests[0].click(`.gap[data-index="${t.right}"]`);
await guests[1].waitForSelector(`.gap.taken[data-index="${t.right}"]:disabled`);
await shot(guests[1], '7-allin');
await host.click('.gap:not(:disabled)'); // Two gaps, both taken: revealed at once.
await phase('name');
await guests[1].waitForFunction(() => /naming the song/.test(document.querySelector('.status').textContent));
for (const p of Object.values(pages)) assert.ok(!(await p.textContent('#app')).includes(t.game.current.title), 'song leaked');
await shot(host, '8-name');
await host.click('#reveal');
await host.waitForSelector('#next:disabled');
await shot(host, '9-score');
await host.click('#score-artist button:has-text("Yes")');
await host.waitForSelector('#next:disabled');
await host.click('#score-title button:has-text("No")');
await host.waitForSelector('#next:not(:disabled)');
await guests[0].waitForFunction(() => document.querySelectorAll('.score [aria-pressed=true]').length === 2);
assert.equal(await guests[0].locator('.score button:not(:disabled)').count(), 0, 'others only watch');
assert.deepEqual((await saved()).game.players.map((p) => p.score), [0.5, 1, 0]);
await host.click('#next');
await playing();
await phase('name'); // Nobody does anything: both timers run out.
console.log('all-in: spots are exclusive, timers run; manual scoring blocks the next song');

// ---- Solo ----
await host.click('#close');
await host.click('#host');
await openRoom();
assert.ok(await host.isChecked('[name=allIn]'), 'rules are remembered');
await host.setChecked('[name=allIn]', false);
await shot(host, 'a-solo-lobby');
if (shots) await host.screenshot({ path: `${shots}/a2-top.png` });
await host.click('#start:has-text("Play solo")');
delete pages.p2; delete pages.p3;
const soloTurn = async (good) => {
  t = await playing();
  await pick(host, good ? t.right : t.wrong);
  await host.click('#reveal');
  await host.click('#score-artist button:has-text("Yes")');
  await host.click('#score-title button:has-text("No")');
};
await soloTurn(true);
await host.click('#next');
await soloTurn(false);
await host.click('#next');
await playing();
await shot(host, 'b-solo-turn');
await soloTurn(false);
await host.click('#next');
await soloTurn(false);
await host.click('#next:has-text("See your score")');
await phase('over');
assert.match(await host.textContent('.status'), /New best: 3 points/);
await shot(host, 'c-solo-over');
const heard = await host.evaluate(() => JSON.parse(localStorage.getItem('popster.played')));
await host.click('#start');
{
  const { game } = await playing();
  const key = (s) => `${s.artist}|${s.title}`.toLowerCase();
  assert.ok(heard.includes(key(t.game.current)), 'the last song is remembered');
  for (const s of [game.timeline[0], game.current]) assert.ok(!heard.includes(key(s)), 'no song comes back in the next game');
}
console.log('solo: three misses, best score, play again');

assert.deepEqual(errors, []);
assert.equal(notFound, 12, 'recovered from a lost device each time the page loaded');
console.log('no page errors');
await browser.close();
process.exit(0);

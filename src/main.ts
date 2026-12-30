import '@fontsource/bowlby-one';
import QRCode from 'qrcode';
import './style.css';
import type { PublicView, Song } from './game';
import { forgetRoom, Host, newRoom, savedRoom } from './host';
import { silent } from './music';
import { GuestNet, newRoomCode } from './net';
import * as spotify from './spotify';

declare const __LAN_ADDRESS__: string;

const app = document.querySelector<HTMLElement>('#app')!;
const NAME_KEY = 'popster.name';

const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const $ = <T extends HTMLElement>(sel: string) => app.querySelector<T>(sel);
const click = (sel: string, fn: () => void) => $(sel)?.addEventListener('click', fn);
const value = (sel: string) => $<HTMLInputElement>(sel)?.value.trim() ?? '';

function joinUrl(code: string): string {
  const url = new URL(location.href);
  if (url.hostname === '127.0.0.1' && __LAN_ADDRESS__) url.hostname = __LAN_ADDRESS__;
  url.search = '';
  url.hash = `join=${code}`;
  return url.href;
}

function keepAwake() {
  const lock = () => {
    if (!document.hidden) navigator.wakeLock?.request('screen').catch(() => {});
  };
  lock();
  document.addEventListener('visibilitychange', lock);
}

// ---------- Before the game ----------

function home(error = '') {
  const saved = savedRoom();
  app.innerHTML = `
    <h1 class="logo">Popster</h1>
    <p class="lead">Hear a song. Put it in the right place in time.</p>
    ${error ? `<p class="error" role="alert">${esc(error)}</p>` : ''}
    ${saved ? `<button id="resume">Resume room ${esc(saved.code)}</button>` : ''}
    <form id="join" class="panel">
      <h2>Join a game</h2>
      <label>Room code <input id="code" class="code" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" required /></label>
      <button>Join</button>
    </form>
    <button id="host" class="secondary">Host a game</button>`;
  $('#join')!.addEventListener('submit', (e) => { e.preventDefault(); join(value('#code').toUpperCase()); });
  click('#host', () => hostSetup());
  if (saved) {
    if (!saved.demo && spotify.loggedIn()) spotify.loadSdk().catch(() => {});
    click('#resume', () => {
      if (saved.demo || spotify.loggedIn()) void openRoom(saved);
      else hostSetup('Log in to Spotify again, then resume from the start page.');
    });
  }
}

function hostSetup(error = '') {
  const ready = spotify.loggedIn();
  if (ready) spotify.loadSdk().catch((e) => hostError(e.message));
  app.innerHTML = `
    <h1 class="logo small">Popster</h1>
    <p id="problem" class="error" role="alert" ${error ? '' : 'hidden'}>${esc(error)}</p>
    ${ready ? `
    <form id="create" class="panel">
      <h2>Host a game</h2>
      <p>Spotify is connected. Music plays from this device. <button type="button" id="logout" class="link">Log out</button></p>
      <label>Your name <input id="name" maxlength="20" value="${esc(localStorage.getItem(NAME_KEY) ?? '')}" /></label>
      <p class="hint">Leave empty if you only run the music.</p>
      <label>Points to win <input id="target" type="number" min="1" max="20" value="5" required /></label>
      <button>Open room</button>
    </form>` : `
    <form id="login" class="panel">
      <h2>Connect Spotify</h2>
      <p>You need Spotify Premium and an app from the <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">Spotify dashboard</a> with this redirect URI:</p>
      <p><code>${esc(spotify.redirectUri())}</code></p>
      <label>Client ID <input id="client" value="${esc(spotify.clientId())}" autocomplete="off" spellcheck="false" required /></label>
      <button>Log in to Spotify</button>
    </form>
    <button id="demo" class="link">Try it without music</button>`}
    <button id="back" class="link">Back</button>`;
  $('#login')?.addEventListener('submit', (e) => {
    e.preventDefault();
    spotify.login(value('#client')).catch((err) => hostError(err.message));
  });
  $('#create')?.addEventListener('submit', (e) => {
    e.preventDefault();
    localStorage.setItem(NAME_KEY, value('#name'));
    void openRoom(newRoom(newRoomCode(), Number(value('#target')), value('#name'), false));
  });
  click('#logout', () => { spotify.logout(); hostSetup(); });
  click('#demo', () => void openRoom(newRoom(newRoomCode(), 5, 'Host', true)));
  click('#back', () => home());
}

function hostError(message: string) {
  const p = $('#problem');
  if (p) { p.textContent = message; p.hidden = false; }
}

async function openRoom(room: ReturnType<typeof newRoom>) {
  let host: Host | null = null;
  const music = room.demo ? silent : new spotify.SpotifyMusic((m) => host?.fail(m));
  music.unlock(); // Must happen before the first await, while the click still counts.
  app.innerHTML = '<h1 class="logo small">Popster</h1><p class="lead">Starting the player…</p>';
  try {
    await music.connect();
  } catch (e) {
    hostSetup((e as Error).message);
    return;
  }
  keepAwake();
  const qr = await QRCode.toDataURL(joinUrl(room.code), { margin: 1, width: 480, color: { dark: '#1d1a3b' } });
  const table = new Table({
    you: room.hostId,
    place: (round, index) => host!.place(room.hostId!, round, index),
    next: (round) => host!.next(round),
    extras: () => hostExtras(host!, qr),
    wire: () => {
      click('#start', () => host!.start());
      click('#replay', () => host!.replay());
      click('#pause', () => host!.togglePause());
      click('#skip', () => host!.skipTurn());
      click('#close', () => {
        if (confirm('Close the room for everyone?')) { forgetRoom(); location.assign(location.pathname); }
      });
    },
    isHost: true,
  });
  host = new Host(room, music, () => { if (host) table.show(host.view); });
  table.show(host.view);
}

function hostExtras(host: Host, qr: string): string {
  const { phase, players } = host.view;
  const { code, demo } = host.room;
  const invite = `
    <div class="invite">
      <img src="${qr}" alt="QR code for joining room ${code}" />
      <p>Scan to join, or enter<br /><strong class="code">${code}</strong><br />at ${esc(joinUrl(code).split('#')[0])}</p>
    </div>`;
  const playing = phase === 'guess' || phase === 'reveal';
  return `
    ${host.netStatus ? `<p class="error" role="status">${esc(host.netStatus)}</p>` : ''}
    ${host.audioError ? `<p class="error" role="alert">${esc(host.audioError)}</p>` : ''}
    ${playing ? `<details><summary>Invite more players</summary>${invite}</details>` : invite}
    ${playing ? '' : `<button id="start" ${players.length < 2 ? 'disabled' : ''}>
      ${players.length < 2 ? 'Waiting for players' : phase === 'over' ? 'Play again' : 'Start the game'}</button>`}
    <div class="controls">
      ${phase === 'guess' ? '<button class="secondary" id="replay">Replay song</button>' : ''}
      ${playing && !demo ? '<button class="secondary" id="pause">Pause / play</button>' : ''}
      ${phase === 'guess' ? '<button class="secondary" id="skip">Skip turn</button>' : ''}
      <button class="link" id="close">Close room</button>
    </div>`;
}

function join(code: string) {
  history.replaceState(null, '', `#join=${encodeURIComponent(code)}`);
  app.innerHTML = `
    <h1 class="logo small">Popster</h1>
    <form id="enter" class="panel">
      <h2>Join room ${esc(code)}</h2>
      <label>Your name <input id="name" maxlength="20" value="${esc(localStorage.getItem(NAME_KEY) ?? '')}" required /></label>
      <button>Join</button>
    </form>
    <button id="back" class="link">Use another code</button>`;
  click('#back', () => { history.replaceState(null, '', location.pathname); home(); });
  $('#enter')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const name = value('#name');
    localStorage.setItem(NAME_KEY, name);
    enterRoom(code, name);
  });
}

function enterRoom(code: string, name: string) {
  // The secret that lets this device back in as the same player.
  const key = `popster.room.${code}`;
  let token = localStorage.getItem(key);
  if (!token) {
    token = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
    localStorage.setItem(key, token);
  }
  keepAwake();
  let connected = false;
  let status = `Connecting to room ${code}…`;
  let view: PublicView | null = null;
  const table = new Table({
    you: null,
    place: (round, index) => net.send({ t: 'place', round, index }),
    next: (round) => net.send({ t: 'next', round }),
    extras: () => (connected ? '' : `<p class="error" role="status">${esc(status)}</p>`),
    wire: () => {},
    isHost: false,
  });
  const waiting = () => {
    app.innerHTML = `<h1 class="logo small">Popster</h1><p class="lead" role="status">${esc(status)}</p>
      <button id="back" class="link">Use another code</button>`;
    click('#back', () => location.assign(location.pathname));
  };
  waiting();
  const net = new GuestNet(code, token, name, {
    connected: (now, problem) => {
      connected = now;
      if (!now) status = problem ?? 'Lost the connection. Reconnecting…';
      if (view) table.show(view);
      else if (!now) waiting();
    },
    state: (you, v) => { view = v; table.options.you = you; table.show(v); },
  });
}

// ---------- The table: what everyone sees during the game ----------

interface TableOptions {
  you: string | null;
  isHost: boolean;
  place(round: number, index: number): void;
  next(round: number): void;
  extras(): string;
  wire(): void;
}

class Table {
  private selected: number | null = null;
  private round = -1;

  constructor(readonly options: TableOptions) {}

  show(v: PublicView) {
    if (v.round !== this.round) { this.round = v.round; this.selected = null; }
    const { you, isHost } = this.options;
    const current = v.players.find((p) => p.id === v.turnId);
    const mine = v.turnId !== null && v.turnId === you;
    const placing = mine && v.phase === 'guess' && v.ready;
    const invitesOpen = $('details')?.hasAttribute('open');

    app.innerHTML = `
      <h1 class="logo small">Popster</h1>
      <ul class="players" aria-label="Scores">${v.players.map((p) => `
        <li class="${p.id === v.turnId && v.phase !== 'over' ? 'turn' : ''} ${p.online ? '' : 'offline'}">
          <span>${esc(p.name)}${p.id === you ? ' (you)' : ''}${p.online ? '' : ', offline'}</span>
          <b>${p.score}</b></li>`).join('')}
      </ul>
      <div class="status" role="status">${this.headline(v, current?.name ?? '', mine)}</div>
      ${v.phase === 'reveal' && (mine || isHost) ? '<button id="next">Next song</button>' : ''}
      ${v.timeline.length ? this.timeline(v, placing) : ''}
      ${placing ? `<div class="confirm"><button id="place" ${this.selected === null ? 'disabled' : ''}>
        ${this.selected === null ? 'Pick a spot' : 'Place it here'}</button></div>` : ''}
      ${this.options.extras()}`;

    if (invitesOpen) $('details')?.setAttribute('open', '');
    app.querySelectorAll<HTMLButtonElement>('.gap').forEach((gap) =>
      gap.addEventListener('click', () => {
        this.selected = Number(gap.dataset.index);
        this.show(v);
        $(`.gap[data-index="${this.selected}"]`)?.focus();
      }));
    click('#place', () => {
      if (this.selected !== null) this.options.place(v.round, this.selected);
    });
    click('#next', () => this.options.next(v.round));
    this.options.wire();
  }

  private headline(v: PublicView, name: string, mine: boolean): string {
    if (v.phase === 'lobby') return `<h2>Waiting to start</h2><p>First to ${v.target} points wins.</p>`;
    if (v.phase === 'guess') {
      if (!v.ready) return '<h2>Finding a song…</h2>';
      return mine ? '<h2>Your turn</h2><p>When did this song come out?</p>'
        : `<h2>${esc(name)} is listening</h2><p>Where would you put it?</p>`;
    }
    const r = v.result;
    const answer = r ? `<p class="answer"><b>${r.song.year}</b> ${esc(r.song.title)}, ${esc(r.song.artist)}</p>` : '';
    if (v.phase === 'reveal') {
      const who = mine ? 'You' : esc(name);
      return `<h2 class="${r?.correct ? 'right' : 'wrong'}">${r?.correct ? `${who} got it right` : `${who} missed`}</h2>${answer}`;
    }
    const best = Math.max(...v.players.map((p) => p.score));
    const winners = v.players.filter((p) => p.score === best).map((p) => esc(p.name));
    return `<h2>${winners.join(' and ')} ${winners.length > 1 ? 'win' : 'wins'}!</h2>${answer}`;
  }

  private timeline(v: PublicView, placing: boolean): string {
    const label = (i: number) => {
      const a = v.timeline[i - 1]?.year, b = v.timeline[i]?.year;
      if (a === undefined) return `Before ${b}`;
      if (b === undefined) return `After ${a}`;
      return a === b ? `In ${a}` : `${a} to ${b}`;
    };
    const gap = (i: number) => placing
      ? `<li><button class="gap" data-index="${i}" aria-pressed="${this.selected === i}">${label(i)}</button></li>` : '';
    const isNew = (s: Song) => v.result?.correct && v.result.song.title === s.title && v.result.song.artist === s.artist;
    return `<ol class="timeline" aria-label="Timeline">${gap(0)}${v.timeline.map((s, i) => `
      <li class="card d${Math.floor(s.year / 10) % 10} ${isNew(s) ? 'new' : ''}">
        <b>${s.year}</b><span>${esc(s.title)}<small>${esc(s.artist)}</small></span></li>${gap(i + 1)}`).join('')}</ol>`;
  }
}

// ---------- Start ----------

async function boot() {
  // Spotify refuses "localhost" as a redirect address, but accepts 127.0.0.1.
  if (location.hostname === 'localhost') { location.hostname = '127.0.0.1'; return; }
  try {
    if (await spotify.handleRedirect()) { savedRoom() ? home() : hostSetup(); return; }
  } catch (e) {
    hostSetup((e as Error).message);
    return;
  }
  const code = /^#join=([A-Za-z]{5})$/.exec(location.hash)?.[1];
  if (code) join(code.toUpperCase());
  else home();
}

void boot();

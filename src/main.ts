import '@fontsource/spicy-rice';
import { html, nothing, render, type TemplateResult } from 'lit-html';
import QRCode from 'qrcode';
import './style.css';
import { flower, garden, logo } from './flower';
import { forgetRoom, Host, newRoom, savedRoom } from './host';
import { silent } from './music';
import { GuestNet, newRoomCode } from './net';
import { packs } from './songs';
import * as spotify from './spotify';
import { Table } from './table';

declare const __LAN_ADDRESS__: string;

const app = document.querySelector<HTMLElement>('#app')!;
const NAME_KEY = 'popster.name';

const show = (content: TemplateResult) => render(content, app);
const small = logo();
const field = (e: Event, name: string) =>
  String(new FormData(e.target as HTMLFormElement).get(name) ?? '').trim();
const problem = (text: string) => (text ? html`<p class="error" role="alert">${text}</p>` : nothing);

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

function home() {
  const saved = savedRoom();
  if (saved && !saved.demo && spotify.loggedIn()) spotify.loadSdk().catch(() => {});
  const resume = () => {
    if (saved!.demo || spotify.loggedIn()) void openRoom(saved!);
    else hostSetup('Log in to Spotify again, then resume from the start page.');
  };
  show(html`
    ${garden}${logo(false)}
    <p class="lead">Hear a song. Put it in the right place in time.</p>
    ${saved ? html`<button id="resume" @click=${resume}>Resume room ${saved.code}</button>` : nothing}
    <form id="join" class="panel" @submit=${(e: Event) => { e.preventDefault(); join(field(e, 'code').toUpperCase()); }}>
      <h2>Join a game</h2>
      <label>Room code <input name="code" class="code" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" required /></label>
      <button>Join</button>
    </form>
    <button id="host" class="secondary" @click=${() => hostSetup()}>Host a game</button>`);
}

/** Shows "Copied", or selects the text where the browser won't let us copy. */
async function copy(e: Event) {
  const button = e.currentTarget as HTMLButtonElement;
  const text = button.previousElementSibling!;
  try {
    await navigator.clipboard.writeText(text.textContent!);
    button.textContent = 'Copied';
    setTimeout(() => (button.textContent = 'Copy'), 2000);
  } catch {
    getSelection()?.selectAllChildren(text);
  }
}

const copyable = (id: string, text: string) => html`
  <span class="copy"><code id=${id}>${text}</code><button type="button" class="secondary" @click=${copy} aria-label="Copy ${text}">Copy</button></span>`;

function ownApp(fail: (e: Error) => void, open: boolean) {
  const submit = (e: Event) => { e.preventDefault(); spotify.login(field(e, 'client')).catch(fail); };
  return html`
    <details id="own" class="panel" ?open=${open || !spotify.builtInClient || spotify.ownClientId() !== ''}>
      <summary>Not on the owner’s list? Use your own Spotify app</summary>
      <p>It’s free with Spotify Premium and takes a few minutes. You do it once on each device you host from.</p>
      <ol>
        <li>Open the <a href="https://developer.spotify.com/dashboard" target="_blank" rel="noopener">Spotify dashboard</a>. Log in with your Premium account and accept the terms.</li>
        <li>Press <b>Create app</b>. Any name and description will do. Spotify allows one app per account, so if you already have one, open its settings instead.</li>
        <li>Under <b>Redirect URIs</b>, paste this address and press <b>Add</b>. It has to match exactly, including the last slash.
          ${copyable('redirect', spotify.redirectUri())}</li>
        <li>If you’re asked which APIs you’ll use, tick <b>Web API</b> and <b>Web Playback SDK</b>. Then press <b>Save</b> at the bottom, or the address is lost.</li>
        <li>Copy the app’s <b>Client ID</b> and paste it here. Leave the client secret where it is.
          <form id="own-login" @submit=${submit}>
            <label>Client ID <input name="client" value=${spotify.ownClientId()} required pattern="\\s*[0-9a-fA-F]{32}\\s*"
              title="32 letters and numbers, from your app in the Spotify dashboard" autocomplete="off" autocapitalize="off" spellcheck="false" /></label>
            <button>Log in with my app</button>
          </form></li>
      </ol>
      <p class="hint"><b>Does Spotify say “redirect_uri: Not matching configuration”?</b> Then the address in step 3 isn’t saved in your app. Open the app’s settings in the dashboard, press Edit, add the address, save, and log in again here.</p>
      <p class="hint">To let friends host with your app, add them under User Management, up to five.</p>
    </details>`;
}

function hostSetup(problemFound: string | Error = '') {
  const error = typeof problemFound === 'string' ? problemFound : problemFound.message;
  const fail = (e: Error) => hostSetup(e);
  const back = html`<button class="link" @click=${home}>Back</button>`;

  if (!spotify.loggedIn()) {
    show(html`${small}${problem(error)}
      ${spotify.builtInClient ? html`
        <form id="login" class="panel" @submit=${(e: Event) => { e.preventDefault(); spotify.login('').catch(fail); }}>
          <h2>Connect Spotify</h2>
          <p>The music plays from this device. You need Spotify Premium, and Popster’s owner has to add your Spotify email first.</p>
          <button>Log in to Spotify</button>
        </form>` : nothing}
      ${ownApp(fail, problemFound instanceof spotify.NoAccess)}
      <button id="demo" class="link" @click=${() => void openRoom(newRoom(newRoomCode(), 'Host', true))}>Try it without music</button>
      ${back}`);
    return;
  }

  if (!error) spotify.loadSdk().catch(fail);
  const create = (e: Event) => {
    e.preventDefault();
    const name = field(e, 'name');
    localStorage.setItem(NAME_KEY, name);
    void openRoom(newRoom(newRoomCode(), name, false));
  };
  show(html`${small}${problem(error)}
    <form id="create" class="panel" @submit=${create}>
      <h2>Host a game</h2>
      <p>Spotify is connected. Music plays from this device.
        <button type="button" class="link" @click=${() => { spotify.logout(); hostSetup(); }}>Log out</button></p>
      <label>Your name <input name="name" maxlength="20" value=${localStorage.getItem(NAME_KEY) ?? ''} /></label>
      <p class="hint">Leave empty if you only run the music.</p>
      <button>Open room</button>
    </form>
    ${back}`);
}

async function openRoom(room: ReturnType<typeof newRoom>) {
  let host: Host | null = null;
  const music = room.demo ? silent : new spotify.SpotifyMusic((m) => host?.fail(m));
  music.unlock(); // Must happen before the first await, while the click still counts.
  show(html`${small}<p class="lead">Starting the player…</p>`);
  try {
    if (!room.demo) await spotify.checkAccess();
    await music.connect();
  } catch (e) {
    hostSetup(e as Error);
    return;
  }
  keepAwake();
  const qr = await QRCode.toDataURL(joinUrl(room.code), { margin: 1, width: 480, color: { dark: '#3b0f3d' } });
  const table = new Table(app, {
    isHost: true,
    send: (msg) => {
      if (msg.t === 'next') host!.next(msg.round);
      else if (msg.t === 'reveal' || msg.t === 'judge') host!.referee(msg);
      else host!.act(room.hostId!, msg);
    },
    extras: () => hostExtras(host!, qr),
  });
  host = new Host(room, music, () => { if (host) table.show(host.view, room.hostId); });
  table.show(host.view, room.hostId);
}

function hostExtras(host: Host, qr: string) {
  const { phase, players, open, ready, solo, packs: chosen, target, allIn, seconds, checkNames } = host.view;
  const { code, demo } = host.room;
  const invite = html`
    <div class="invite">
      <img src=${qr} alt="QR code for joining room ${code}" />
      <p>Scan to join, or enter<br /><strong class="code">${code}</strong><br />at ${joinUrl(code).split('#')[0]}</p>
      <p class="hint">Play in the same room: the music only comes from this device.</p>
    </div>`;
  const playing = phase !== 'lobby' && phase !== 'over';
  const listening = phase === 'guess' || phase === 'name' || phase === 'tiebreak';
  const picker = html`
    <fieldset class="packs">
      <legend>Song packs</legend>
      ${packs.map((p) => html`<button type="button" aria-pressed=${chosen.includes(p.id)} data-pack=${p.id}
        @click=${() => host.togglePack(p.id)}>${flower(7)}<span>${p.name}<small>${p.songs.length} songs</small></span></button>`)}
      <p>Pick one or mix several.</p>
    </fieldset>`;
  const number = (name: 'target' | 'seconds', label: string, min: number, max: number, value: number) => html`
    <label class="number">${label} <input name=${name} type="number" inputmode="numeric" min=${min} max=${max} .value=${String(value)}
      @change=${(e: Event) => {
        const input = e.target as HTMLInputElement;
        const n = Math.min(max, Math.max(min, Math.round(Number(input.value)) || value));
        input.value = String(n);
        host.setOptions({ [name]: n });
      }} /></label>`;
  const check = (name: 'allIn' | 'checkNames', label: string, hint: string, value: boolean) => html`
    <label class="check"><input name=${name} type="checkbox" .checked=${value}
      @change=${(e: Event) => host.setOptions({ [name]: (e.target as HTMLInputElement).checked })} />
      <span>${label}<small>${hint}</small></span></label>`;
  const options = html`
    <fieldset class="panel options">
      <legend>Rules</legend>
      ${players.length > 1 ? number('target', 'Points to win', 1, 20, target) : nothing}
      ${players.length > 1
        ? check('allIn', 'All-in', 'When time runs out, anyone can take a spot.', allIn)
        : check('allIn', 'Time limit', 'Too slow counts as a miss. With more players, this is all-in.', allIn)}
      ${allIn ? number('seconds', 'Seconds', 3, 120, seconds) : nothing}
      ${check('checkNames', 'Speak or type title and artist', 'Otherwise say them out loud and score them yourselves.', checkNames)}
    </fieldset>`;
  const close = () => {
    if (confirm('Close the room for everyone?')) { forgetRoom(); location.assign(location.pathname); }
  };
  return html`
    ${host.netStatus ? html`<p class="error" role="status">${host.netStatus}</p>` : nothing}
    ${problem(host.audioError)}
    ${playing ? html`<details><summary>Invite more players</summary>${invite}</details>` : html`${invite}${picker}${options}`}
    ${playing ? nothing : html`<div class="confirm"><button id="start" ?disabled=${players.length < 1} @click=${() => { host.start(); scrollTo(0, 0); }}>
      ${!players.length ? 'Waiting for players' : phase === 'over' ? 'Play again' : players.length === 1 ? 'Play solo' : 'Start the game'}</button></div>`}
    <div class="controls">
      ${listening ? html`<button class="secondary" id="replay" @click=${() => host.replay()}>Replay song</button>` : nothing}
      ${playing && !demo ? html`<button class="secondary" id="pause" @click=${() => host.togglePause()}>${host.paused ? 'Play' : 'Pause'}</button>` : nothing}
      ${(phase === 'guess' && !open && !(solo && ready)) || phase === 'tiebreak' ? html`<button class="secondary" id="skip" @click=${() => host.skipTurn()}>${phase === 'guess' ? 'Skip turn' : 'Stop waiting'}</button>` : nothing}
      <button class="link" id="close" @click=${close}>Close room</button>
    </div>`;
}

function join(code: string) {
  history.replaceState(null, '', `#join=${encodeURIComponent(code)}`);
  const enter = (e: Event) => {
    e.preventDefault();
    const name = field(e, 'name');
    localStorage.setItem(NAME_KEY, name);
    enterRoom(code, name);
  };
  show(html`${small}
    <form id="enter" class="panel" @submit=${enter}>
      <h2>Join room ${code}</h2>
      <label>Your name <input name="name" maxlength="20" value=${localStorage.getItem(NAME_KEY) ?? ''} required /></label>
      <button>Join</button>
    </form>
    <button class="link" @click=${() => { history.replaceState(null, '', location.pathname); home(); }}>Use another code</button>`);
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
  let seated = false;
  let status = `Connecting to room ${code}…`;
  const table = new Table(app, {
    isHost: false,
    send: (msg) => net.send(msg),
    extras: () => (connected ? nothing : html`<p class="error" role="status">${status}</p>`),
  });
  const waiting = () => show(html`${small}<p class="lead" role="status">${status}</p>
    <button class="link" @click=${() => location.assign(location.pathname)}>Use another code</button>`);
  waiting();
  const net = new GuestNet(code, token, name, {
    connected: (now, trouble) => {
      connected = now;
      if (!now) status = trouble ?? 'Lost the connection. Reconnecting…';
      if (seated) table.draw();
      else if (!now) waiting();
    },
    state: (you, view) => { seated = true; table.show(view, you); },
  });
}

// ---------- Start ----------

async function boot() {
  // Spotify refuses "localhost" as a redirect address, but accepts 127.0.0.1.
  if (location.hostname === 'localhost') { location.hostname = '127.0.0.1'; return; }
  try {
    if (await spotify.handleRedirect()) {
      show(html`${small}<p class="lead">Connecting to Spotify…</p>`);
      await spotify.checkAccess();
      savedRoom() ? home() : hostSetup();
      return;
    }
  } catch (e) {
    hostSetup(e as Error);
    return;
  }
  const code = /^#join=([A-Za-z]{5})$/.exec(location.hash)?.[1];
  if (code) join(code.toUpperCase());
  else home();
}

void boot();

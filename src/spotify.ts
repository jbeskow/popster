import type { Song } from './game';
import { SongNotFound, type MusicProvider } from './music';

const SCOPES = 'streaming user-read-email user-read-private user-read-playback-state user-modify-playback-state';
const CLIENT_KEY = 'popster.spotify.client';
const TOKEN_KEY = 'popster.spotify.token';
const PKCE_KEY = 'popster.spotify.pkce';

interface Token { access: string; refresh: string; expires: number }

export const clientId = (): string =>
  localStorage.getItem(CLIENT_KEY) || import.meta.env.VITE_SPOTIFY_CLIENT_ID || '';
/** Set when this device uses its own Spotify app instead of the built-in one. */
export const ownClientId = (): string => localStorage.getItem(CLIENT_KEY) ?? '';
export const builtInClient = Boolean(import.meta.env.VITE_SPOTIFY_CLIENT_ID);
export const redirectUri = (): string => location.origin + location.pathname.replace(/index\.html$/, '');
export const loggedIn = (): boolean => localStorage.getItem(TOKEN_KEY) !== null;
export const logout = (): void => localStorage.removeItem(TOKEN_KEY);

// ---------- Login: authorization code with PKCE, so no backend or secret ----------

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const randomString = () => base64url(crypto.getRandomValues(new Uint8Array(48)));

export async function login(id: string): Promise<void> {
  // Only remember a different app, so a new built-in one reaches everybody.
  if (id && id !== import.meta.env.VITE_SPOTIFY_CLIENT_ID) localStorage.setItem(CLIENT_KEY, id);
  else localStorage.removeItem(CLIENT_KEY);
  if (!clientId()) throw new Error('Enter a Client ID first.');
  const verifier = randomString();
  const state = randomString();
  sessionStorage.setItem(PKCE_KEY, JSON.stringify({ verifier, state }));
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  location.assign('https://accounts.spotify.com/authorize?' + new URLSearchParams({
    client_id: clientId(), response_type: 'code', redirect_uri: redirectUri(), scope: SCOPES, state,
    code_challenge_method: 'S256', code_challenge: base64url(new Uint8Array(hash)),
    ...(refused && { show_dialog: 'true' }), // Lets you switch to another Spotify account.
  }));
}

/** Finishes the login if we just came back from Spotify. Returns true if we did. */
export async function handleRedirect(): Promise<boolean> {
  const params = new URLSearchParams(location.search);
  if (!params.has('state') || !(params.has('code') || params.has('error'))) return false;
  history.replaceState(null, '', location.pathname);
  const saved = JSON.parse(sessionStorage.getItem(PKCE_KEY) ?? 'null');
  sessionStorage.removeItem(PKCE_KEY);
  if (params.has('error')) throw new Error(`Spotify login was not completed (${params.get('error')}).`);
  if (!saved || saved.state !== params.get('state')) throw new Error('Spotify login expired. Try again.');
  await requestToken({
    grant_type: 'authorization_code', code: params.get('code')!,
    redirect_uri: redirectUri(), code_verifier: saved.verifier,
  });
  return true;
}

async function requestToken(body: Record<string, string>): Promise<Token> {
  const res = await fetch('https://accounts.spotify.com/api/token', {
    method: 'POST', body: new URLSearchParams({ client_id: clientId(), ...body }),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (json.error === 'invalid_grant') logout();
    throw new Error(`Spotify login failed: ${json.error_description ?? json.error ?? res.status}`);
  }
  const token: Token = {
    access: json.access_token,
    refresh: json.refresh_token ?? body.refresh_token,
    expires: Date.now() + json.expires_in * 1000,
  };
  localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  return token;
}

let refreshing: Promise<Token> | null = null;

async function accessToken(): Promise<string> {
  const token: Token | null = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null');
  if (!token) throw new Error('Log in to Spotify first.');
  if (Date.now() < token.expires - 60_000) return token.access;
  // Refresh tokens rotate, so two refreshes must never run at once.
  refreshing ??= requestToken({ grant_type: 'refresh_token', refresh_token: token.refresh })
    .finally(() => (refreshing = null));
  return (await refreshing).access;
}

// ---------- Web API ----------

class ApiError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

async function api(method: string, path: string, body?: unknown): Promise<any> {
  const res = await fetch('https://api.spotify.com/v1' + path, {
    method,
    headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json: any = null;
  try { json = JSON.parse(text); } catch { /* player endpoints answer with no JSON */ }
  if (!res.ok) throw new ApiError(res.status, `Spotify: ${json?.error?.message ?? text.slice(0, 200) ?? res.status} (${res.status})`);
  return json;
}

/** Spotify let this person log in, but won't let them use the app. */
export class NoAccess extends Error {}
let refused = false;

/**
 * Anyone can log in to an app in development mode, but for people who aren't on
 * its list every call fails with 403. Logs out then, so another app can be used.
 */
export async function checkAccess(): Promise<void> {
  try {
    await api('GET', '/me');
  } catch (e) {
    // Other trouble, such as a bad connection, shows up when the player starts.
    if (!(e instanceof ApiError) || e.status !== 403) return;
    logout();
    refused = true;
    if (!/not registered|not approved/i.test(e.message)) throw new NoAccess(e.message);
    throw new NoAccess(ownClientId()
      ? 'This Spotify account isn’t on your app’s list. Log in with the account that created the app, or add this one under User Management in the dashboard.'
      : 'This Spotify account isn’t on the Popster owner’s list. Ask to be added, or use your own Spotify app: the steps are below.');
  }
}

const normalize = (s: string) =>
  s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]/g, '');
const UNWANTED = /\b(live|remix|karaoke|cover|instrumental|sped up|slowed|acoustic|demo)\b/i;

const bare = (title: string) => normalize(title.replace(/\(.*?\)/g, '')) || normalize(title);

export function pickTrack(song: Song, tracks: any[]): string | null {
  const matches = tracks.filter((t) =>
    t.is_playable !== false
    && t.artists.some((a: any) => normalize(a.name) === normalize(song.artist))
    && (normalize(t.name).startsWith(normalize(song.title)) || bare(t.name).startsWith(bare(song.title))));
  return (matches.find((t) => !UNWANTED.test(t.name.slice(song.title.length))) ?? matches[0])?.uri ?? null;
}

// ---------- Playback in this browser tab ----------

let sdk: Promise<void> | null = null;

/** Load early: the player has to exist inside the click that unlocks audio. */
export function loadSdk(): Promise<void> {
  return (sdk ??= new Promise((resolve, reject) => {
    (window as any).onSpotifyWebPlaybackSDKReady = resolve;
    const script = document.createElement('script');
    script.src = 'https://sdk.scdn.co/spotify-player.js';
    script.onerror = () => { sdk = null; script.remove(); reject(new Error('Could not load the Spotify player.')); };
    document.head.append(script);
  }));
}

export class SpotifyMusic implements MusicProvider {
  private player: any = null;
  private device = '';
  private uris = new Map<string, string>();
  private registering: Promise<void> | null = null;
  private settle: ((error?: Error) => void) | null = null;
  private playId = 0;

  constructor(private onError: (message: string) => void) {}

  unlock() {
    const Spotify = (window as any).Spotify;
    if (!this.player && Spotify) {
      this.player = new Spotify.Player({
        name: 'Popster', volume: 0.8,
        getOAuthToken: (cb: (token: string) => void) =>
          accessToken().then(cb, (e) => this.onError(e.message)),
      });
    }
    this.player?.activateElement();
  }

  async connect() {
    await loadSdk();
    if (!this.player) this.unlock();
    const on = (event: string, message: string) =>
      this.player.addListener(event, (e: any) => {
        const text = `${message} ${e?.message ?? ''}`.trim();
        this.settle?.(new Error(text));
        this.onError(text);
      });
    this.player.addListener('ready', (e: any) => { this.device = e.device_id; this.settle?.(); });
    on('initialization_error', 'This browser cannot play Spotify.');
    on('authentication_error', 'Spotify login was rejected.');
    on('account_error', 'The host needs Spotify Premium.');
    this.player.addListener('playback_error', (e: any) => this.onError(`Playback failed: ${e.message}`));
    this.player.addListener('autoplay_failed', () => this.onError('The browser blocked the sound. Press “Replay song”.'));
    await this.register();
  }

  /** Connects the player and waits until Spotify has given it a device id. */
  private register(): Promise<void> {
    return (this.registering ??= new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() =>
        this.settle?.(new Error('The Spotify player did not start. Reload and try again.')), 15_000);
      this.settle = (error) => {
        clearTimeout(timer);
        this.settle = this.registering = null;
        if (error) reject(error); else resolve();
      };
      this.player.connect();
    }));
  }

  async load(song: Song) {
    const key = `${song.artist}|${song.title}`;
    const known = this.uris.get(key);
    if (known) return known;
    const q = `track:${song.title.replace(/["():]/g, ' ')} artist:${song.artist.replace(/["*:]/g, ' ')}`;
    const found = await api('GET', '/search?' + new URLSearchParams({ q, type: 'track', limit: '10' }));
    const uri = pickTrack(song, found.tracks.items);
    if (!uri) throw new SongNotFound(key);
    this.uris.set(key, uri);
    return uri;
  }

  async play(uri: string) {
    const id = ++this.playId;
    // The player can report "ready" before Spotify's servers know the device, and
    // a sleeping phone loses it again. Wake it up first, then register it anew.
    for (let attempt = 1; id === this.playId; attempt++) {
      try {
        await api('PUT', `/me/player/play?device_id=${encodeURIComponent(this.device)}`, { uris: [uri], position_ms: 0 });
        return;
      } catch (e) {
        if (!(e instanceof ApiError) || e.status !== 404) throw e;
        if (attempt === 9) throw new Error(await this.explainMissingDevice());
      }
      if (id !== this.playId) return;
      if (attempt % 3 === 0) {
        this.player.disconnect();
        await this.register();
      } else {
        await api('PUT', '/me/player', { device_ids: [this.device], play: false }).catch(() => {});
        await new Promise((r) => setTimeout(r, 1000));
      }
    }
  }

  private async explainMissingDevice(): Promise<string> {
    const devices: any[] = await api('GET', '/me/player/devices').then((r) => r.devices, () => []);
    const names = devices.map((d) => d.name).join(', ') || 'none';
    const listed = devices.some((d) => d.id === this.device) ? 'listed' : 'not listed';
    return `Spotify can’t find the player in this browser. Press “Replay song”, or reload and resume. (Popster ${listed}; devices: ${names})`;
  }

  async setPaused(paused: boolean) { await (paused ? this.player?.pause() : this.player?.resume()); }
}

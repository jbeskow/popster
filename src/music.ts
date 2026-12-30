import type { Song } from './game';

export class SongNotFound extends Error {}

/** Where the music comes from. The game itself knows nothing about Spotify. */
export interface MusicProvider {
  /** Call from a click handler: browsers only unlock audio on a user gesture. */
  unlock(): void;
  connect(): Promise<void>;
  /** Resolves a song to a playable id, or throws SongNotFound. */
  load(song: Song): Promise<string>;
  play(id: string): Promise<void>;
  setPaused(paused: boolean): Promise<void>;
}

/** Makes no sound. For trying the multiplayer part without Spotify. */
export const silent: MusicProvider = {
  unlock() {},
  async connect() {},
  load: async (song) => song.title,
  async play() {},
  async setPaused() {},
};

import { songKey, type Song } from './game';
import blandat from './packs/blandat.txt?raw';
import dans from './packs/dans.txt?raw';
import lugna from './packs/lugna.txt?raw';
import rock from './packs/rock.txt?raw';
import soul from './packs/soul.txt?raw';
import svenska from './packs/svenska.txt?raw';
import synth from './packs/synth.txt?raw';

// One song per line in src/packs: year|artist|title, and optionally other artist
// names that count, separated by commas. The year is the song's first release.
// Spotify only has the album date, which is wrong for remasters and compilations.

export interface Pack { id: string; name: string; songs: Song[] }

const pack = (id: string, name: string, text: string, lang?: string): Pack => ({
  id, name,
  songs: text.trim().split('\n').map((line) => {
    const [year, artist, title, also] = line.trim().split('|');
    return { year: Number(year), artist, title, ...(also && { also: also.split(',') }), ...(lang && { lang }) };
  }),
});

export const packs: Pack[] = [
  pack('blandat', 'Blandade hits', blandat),
  pack('svenska', 'Svenska klassiker', svenska, 'sv-SE'),
  pack('synth', 'Synth och elektroniskt', synth),
  pack('rock', 'Rockrökare', rock),
  pack('lugna', 'Lugna favoriter', lugna),
  pack('soul', 'Soul, R&B och hiphop', soul),
  pack('dans', 'Skaka rumpa', dans),
];

/** The songs of the chosen packs. A song in several packs counts once. */
export function songsIn(ids: readonly string[]): Song[] {
  const all = packs.filter((p) => ids.includes(p.id)).flatMap((p) => p.songs);
  return [...new Map(all.map((s) => [songKey(s), s])).values()];
}

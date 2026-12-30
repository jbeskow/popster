# Popster

Proof of concept of a multiplayer music game. One device is the host: it plays
songs from Spotify and runs the game. Players take turns placing the song on a
shared timeline.

- **Right spot:** 1 point, and the song joins the timeline.
- **Title and artist:** after placing, the player whose turn it is names the song
  out loud, sees the answer, and scores each with yes or no. ½ point each, even if
  the spot was wrong. Optionally they type or speak it into the phone, which fills
  in the scores for them.
- **All-in (optional):** if the player hasn't placed the song in time, everyone
  gets as long again to take a spot. One each, first come, first served.
- **Solo:** with one player, three misplaced songs end the game. Beat your best score.
- **No repeats:** the host device remembers what it has played, and picks songs it
  hasn't, or those from longest ago.
- **Winning:** the round is always finished first. If the leaders are level, they
  each enter the year of a new song, and the closest wins.

## Set up Spotify

1. The host needs Spotify Premium. Players need nothing.
2. Create an app in the [Spotify dashboard](https://developer.spotify.com/dashboard)
   and select Web API and Web Playback SDK.
3. Add the redirect URI `http://127.0.0.1:5173/`, plus your HTTPS address if you
   deploy. It must match exactly, including the last slash.
4. If someone other than the app owner hosts, add them under User Management.

There is no client secret. The Client ID is public and built in from `.env`.
To use another app, change it there. A host can also use their own app: the login
screen has a step-by-step guide.

## Run

    npm install
    npm run dev

Open http://127.0.0.1:5173/ on the host. Phones on the same Wi-Fi scan the QR
code. Phones don't stay awake over plain HTTP, so use the published version for
real play sessions.

## Publish

Every push to `main` publishes to https://jbeskow.github.io/popster/ through
GitHub Actions. Once, under Settings > Pages, set Source to "GitHub Actions".
Add that address as a redirect URI in the Spotify dashboard too.

## Server

None of our own. PeerJS' free cloud broker introduces the devices, then game data
goes directly between them (or through a PeerJS relay if a network blocks that).
To use your own broker, run `npx peerjs --port 9000` and set `VITE_PEER_HOST`,
`VITE_PEER_PORT`, `VITE_PEER_PATH` and `VITE_PEER_SECURE`.

## Code

- `src/game.ts` rules, no I/O
- `src/host.ts` runs the game on the host
- `src/net.ts` PeerJS links and reconnecting
- `src/spotify.ts` login, search, playback (`src/music.ts` is the interface)
- `src/packs/*.txt` the songs, one per line: `year|artist|title|other artists that count`.
  Add a pack by adding a file and listing it in `src/songs.ts`
- `src/match.ts` forgiving title and artist check
- `src/speech.ts` speech recognition (runs in the browser, which may send audio to Google or Apple)
- `src/table.ts` the game screen
- `src/main.ts` start, setup and join screens

`npm test` checks the rules. `npm run e2e` plays a full game in three browsers
with a fake Spotify (needs Playwright).

## Note

Spotify's developer policy does not allow games or music quizzes. Treat this as a
private experiment.

# Popster

Proof of concept of a multiplayer music game. One device is the host: it plays
songs from Spotify and runs the game. Players take turns placing the song on a
shared timeline. Right spot: one point, and the song joins the timeline.

## Set up Spotify

1. The host needs Spotify Premium. Players need nothing.
2. Create an app in the [Spotify dashboard](https://developer.spotify.com/dashboard)
   and select Web API and Web Playback SDK.
3. Add the redirect URI `http://127.0.0.1:5173/`, plus your HTTPS address if you
   deploy. It must match exactly, including the last slash.
4. If someone other than the app owner hosts, add them under User Management.

There is no client secret. You paste the Client ID into the app, or set
`VITE_SPOTIFY_CLIENT_ID` in `.env.local`.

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
- `src/songs.ts` songs and years. Edit this to change the music
- `src/main.ts` screens

`npm test` checks the rules. `npm run e2e` plays a full game in three browsers
with a fake Spotify (needs Playwright).

## Note

Spotify's developer policy does not allow games or music quizzes. Treat this as a
private experiment.

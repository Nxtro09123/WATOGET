# WATOGET project

## What is in this ZIP
- `public/index.html`  The complete WATOGET frontend (single file: login, dashboard, carousel, live rooms,
  private rooms, chat, reactions, XP, follows, profile, player). Logo: `public/logo.webp`.
- `server/server.js`   Node reference backend (Express + Socket.IO + JWT): auth, profiles, live rooms,
  join requests, roles, XP limits and ranking, follows, reports, private-room invites, TMDB catalog job.
- `package.json`, `.env.example`

## Honest status
- The frontend currently stores everything in the browser (localStorage) and syncs only between tabs of the
  same browser. It is NOT connected to `server/server.js` yet. Wiring it up means replacing the localStorage
  reads and writes with REST and Socket.IO calls (accounts, rooms, chat, XP, WebRTC signalling).
- `server/server.js` has only been syntax-checked. It has never been run or load-tested. It keeps data in memory;
  swap the Maps for PostgreSQL or Supabase before real use.
- Real posters and trending: set `TMDB_KEY`, deploy, then paste the server URL in Profile > Settings.
  Show TMDB attribution (the UI does this once TMDB data loads).
- Camera, microphone and screen sharing need HTTPS and a top-level page (not an embedded frame).
- Voice and live video at scale: use LiveKit or another SFU, and a TURN server (Twilio, Metered, coturn).
- Streaming services (Netflix, Disney+, Apple TV, Prime, MX Player, Crunchyroll) offer no sign-in or embedding
  for third-party apps and use DRM. WATOGET only opens them and syncs with a countdown. YouTube can use the official
  embed and Google OAuth (not implemented).
- Sports rooms are fan discussions. Fixtures need a licensed provider (API-Football, CricAPI).

## Run locally
```
npm install
cp .env.example .env     # set JWT_SECRET (and TMDB_KEY if you have one)
export $(grep -v '^#' .env | xargs) && npm start
```
Open http://localhost:3000 (microphones work on localhost; elsewhere you need HTTPS).

## Deploy
Any Node host with HTTPS (Render, Railway, Fly.io, a VPS behind Caddy or nginx). Set the same environment variables.
To host only the frontend, upload `public/` to any static host.

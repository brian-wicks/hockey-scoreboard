# Hockey Scoreboard

Scoring software for ice hockey games that are streamed or shown on a rink screen. An operator keeps score from the control panel, and the overlay, jumbotron, results and pre-show screens update as each goal, shot, penalty and clock change is entered.

It runs as a website, where operators sign in with Google, or as a desktop app for rinks without usable wifi. The desktop app needs no sign-in and keeps its data on the computer it runs on.

## Screens

| Screen | Route | Used for |
|---|---|---|
| Dashboard | `/` | Starting a game and opening saved ones |
| Control panel | `/game` | Keeping score: clock, goals, shots, penalties, lower thirds |
| Team library | `/teams` | Saving teams and rosters for later games |
| Overlay | `/overlay` | A browser source for OBS or vMix, on a transparent background |
| Jumbotron | `/jumbotron` | The rink screen, full screen or in the corner layout for LED controllers |
| Results and pre-show | `/results`, `/preshow` | Before and after the game |

Each screen also has a read-only version under `/share/<link>/`, so it can be opened on another machine without signing in. A second operator can keep score from another device with a link and PIN.

## Running it locally

You need Node.js. The project is developed on Node 26.

```sh
npm install
cp .env.example .env   # then fill in the Firebase values
npm run dev
```

`npm run dev` builds the client and starts the server on the port in `.env` (3696 by default). Without Firebase config the build stops and lists what's missing. To try the app without a Firebase project, set `LOCAL_MODE=true` and `VITE_LOCAL_MODE=true` in `.env`: the first is read by the server and the second by the browser code. That turns sign-in off, so only do it on your own machine.

Data is stored in SQLite under `data/` unless `DB_BACKEND=firestore` is set. Staging and production use Firestore.

## The desktop app

```sh
npm run electron:dev     # build and open it
npm run electron:build   # build installers into release/
```

The desktop app serves the same screens from `http://localhost:3969`, and moves to a free port if that one is taken. Its OBS setup guide can connect to OBS 28 or later and add a scene for each screen. Network access can be turned on so tablets on the same wifi can open share links. [docs/offline-at-the-rink.md](docs/offline-at-the-rink.md) covers using it at a rink.

## Tests and checks

```sh
npm test         # Vitest
npm run lint     # type-check
```

The tests run the server against an in-memory database (`src/test/support/memoryDatabase.ts`), so they never touch `data/` or Firestore.

## Deploying

`npm run deploy:stage` and `npm run deploy:prod` deploy `origin/main` with pm2, using `ecosystem.config.cjs` and the `DEPLOY_*` values in `.env`. Push to `main` first.

## Code layout

- `src/` holds the React client: screens in `src/components`, shared state in `src/store/`.
- `serverApp.ts` is the Express and Socket.IO server. Route groups and server helpers are in `src/server/`.
- `src/db/` has the SQLite and Firestore storage, both behind the interface in `src/db/types.ts`.
- `electron/` starts the server inside the desktop app.
- `design.md` describes the look of the operator and broadcast screens.

## More documentation

- [docs/offline-at-the-rink.md](docs/offline-at-the-rink.md): running the desktop app at a rink
- [docs/importing-teams.md](docs/importing-teams.md): loading teams into the team library
- [docs/connection-monitoring.md](docs/connection-monitoring.md): reading the connection reports screens send after a dropout

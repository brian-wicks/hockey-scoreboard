# Working on this project

## Commands

- `npm test` runs the tests (vitest). `npm run lint` runs the type check (tsc).
- `npm run dev` builds the web app and starts the server locally. `npm run build` only builds the web app.
- `npm run electron:dev` builds the desktop app's code and runs it with Electron, without packaging it.
- `npm run electron:build` packages the desktop app into `release/`: the app in `release/mac-arm64/Hockey Scoreboard.app` and an installer in `release/Hockey Scoreboard-<version>-arm64.dmg`. Open the app with `open "release/mac-arm64/Hockey Scoreboard.app"`. Builds aren't notarised, so another Mac asks before opening one.
- `npm run deploy:stage` and `npm run deploy:prod` deploy `origin/main`, so push first. See the README.

## Test-driven development

Follow test-driven development for every new feature, behaviour change and bug fix:

1. Write the test first and run it. Check that it fails for the reason you expect.
2. Write the smallest change that makes it pass.
3. Tidy up while the tests still pass, then run `npm test` and `npm run lint`.

For a bug, the first test reproduces the bug.

Test every place a rule is enforced, not only the main path. For example, a game state rule may need tests for the server's socket events and its patch handler, for both jumbotron designs (standard and rink), and for the overlay ignoring data meant for another screen.

Some things can't be tested in jsdom, such as CSS sizes and layout. Say so, and check them another way, for example by rendering a before-and-after preview.

Make sure each behaviour a change adds has a test. When reporting the change, don't describe the TDD steps or which tests failed first. Only say how many tests were added, removed and changed.

In tests, stub `requestAnimationFrame` with `setTimeout`. A synchronous stub recurses forever through the dropdown's frame-by-frame placement loop.

## Writing copy

All text people read follows `tropes.md` at the repo root: interface text, docs, changelog notes, commit messages and pull requests. Write plain, specific, sentence-case text that says what something does. Read `tropes.md` again before larger copy work.

## Changelog and releases

- The changelog is `src/data/changelog.ts`. Never edit existing entries.
- Each note is one short, simple sentence under `added`, `changed`, `fixed` or `removed`.
- A release bumps `package.json` and `package-lock.json` together with `npm version <version> --no-git-tag-version`, then adds the new entry at the top of the changelog.

## Git

- Commit, push and deploy only when asked.
- Keep `.claude/` out of git.

## Code conventions

- Game state types live in `src/types/game.ts`, which the server and the app both import. Store-only types stay in `src/store/types.ts`, and server-only types stay in `src/server/gameTypes.ts`.
- Make ids with `newOpId` from `src/utils/gamePatch.ts`, not `crypto.randomUUID`. `crypto.randomUUID` only exists on https and localhost, so it fails on a tablet connected to the desktop app over plain http on the local network.
- Dropdowns and popovers are portalled to `<body>` and placed with `useDropdownPlacement` and `popoverPosition` in `src/components/control-panel/DropdownInputs.tsx`. These follow the field while the iPad keyboard opens and correct for Safari measuring from the visible area. Use them for any new popover instead of CSS `absolute`.
- Modals use `useModalKeyboard` (Enter submits, Escape closes) and `useConfirmClose` (asks before discarding typed input) from `src/hooks/useModalKeyboard.tsx`.
- Tell the operator about failed actions with the store's `showNotice`.
- The standard jumbotron design is sized in em, so the whole board scales with its container. The rink design (`src/components/jumbotron/RinkBoard.tsx`) copies the rink's own scoreboard software pixel for pixel. Its only exception is the penalty rows, which are larger so they can be read from across the rink.

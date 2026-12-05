# AIMS Chess Coach (demo)

Game review and puzzles from your own mistakes. Runs in the browser: no sign-in, nothing uploaded.

![AIMS Chess Coach reviewing a finished sample game](docs/screenshot.png)

## Fair play: post-game coaching only
- This coach is for **finished games only**. It never gives help during a game against another person.
- Using engine help during a live or rated game breaks the fair-play rules of chess.com, lichess and other chess sites. Don't use this tool, or any engine, while a game is in progress.
- It does not connect to chess.com or any other site, and it does not read the screen. You paste or upload a PGN of a game that is already over.
- Not affiliated with or endorsed by chess.com or any chess site.

## How it works
- Input: a finished game in PGN (pasted or uploaded). Unfinished games (`*`) and custom-start games are refused.
- Engine: Stockfish 19 lite, single thread, in a Web Worker (`public/engine/`, GPL-3, source: https://github.com/nmrugg/stockfish.js).
- Rules: never helps during a game against a person; no rating promises; no chess.com data.

## Saved on the device (phase 2)
- Games and puzzles are kept in this browser (IndexedDB, `src/lib/db.ts`). No sign-in, no server copy.
- Stored game = moves, result, date, time control and the player's own name. Opponent names and site links are dropped.
- Daily puzzles: Leitner boxes, back after 1/2/4/8/16 days, at most 10 a day. Wrong first try or "show the answer" = back to box 1.
- Backup: one JSON file (`aims-chess-backup-YYYY-MM-DD.json`). Restore checks the file and merges; it never deletes anything on the device.

## Commands
- `npm run dev`: local dev server
- `node --experimental-strip-types test/review.test.ts`: review logic against the real engine
- `node --experimental-strip-types test/store.test.ts`: saving, schedule and backup logic
- `node test/e2e.mjs`: end-to-end in Chrome against a running copy (`URL=...`, default `http://localhost:5173`; screenshots in `review/`)
- `npm run build` then `npx wrangler deploy`: preview Worker `aims-chess-preview` (noindex, no custom domain)

## Licence
- **App code:** MIT, see `LICENSE`. Copyright (c) 2026 AIMS (aimsoffice.com).
- **Separate component, not MIT: the Stockfish chess engine** in `public/engine/`. Stockfish 19 lite (WebAssembly build from https://github.com/nmrugg/stockfish.js) is free software under the **GNU General Public License v3**; the full text is in `public/engine/Copying.txt`. Its source code is available from that repository and from https://github.com/official-stockfish/Stockfish. The app only runs the engine as a separate Web Worker file.
